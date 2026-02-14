/**
 * editor.js - Level Editor Module for "Unscrew It"
 *
 * All editor-related logic is isolated in this file.
 * The main game code (game_code.html) exposes a lightweight gameAPI with hooks;
 * this module registers callbacks to handle editor input, rendering, and menus.
 *
 * Loading:
 *   - Automatically loaded when URL contains ?mode=edit (see bottom of game_code.html)
 *   - The Astrocade platform may also inject this file when entering edit mode.
 *
 * Dependencies: window.gameAPI (exposed by game_code.html)
 * 
 * 用户点击/拖拽
    │
    ▼
game_code.html (输入事件)
    │ gameMode === 'edit' ?
    ▼
editor.js hooks (处理输入)
    │
    ├──▶ editSelectedObject (编辑器内部状态)
    ├──▶ lib.editMenu.open() (弹出属性面板 → 平台 UI)
    └──▶ 修改 bolt/part 对象位置 (运行时状态)
              │
              ▼
         updateGameConfigFromState()
              │
              ▼
         window.gameConfig (持久化配置数据)
              │
              ▼
         包装器"保存"按钮 → game_config.json
 * 
 */

// 整个文件包裹在 (function(){...})() 中，形成独立作用域，内部变量不会泄露到全局
(function () {
    // 'use strict' 启用严格模式，防止意外全局变量
    'use strict';

    console.log('[Editor IIFE] START');

    // 获取游戏主代码暴露的 API 接口
    var api = window.gameAPI;
    // 如果 gameAPI 不存在（比如脚本加载顺序错误），直接报错退出，不会崩溃
    if (!api) {
        console.error('[Editor] window.gameAPI not found. Ensure editor.js loads after the game script.');
        return;
    }
    console.log('[Editor IIFE] gameAPI found');

    // ==================== EDITOR STATE ====================

    // 当前选中的对象（螺栓或零件），null 表示未选中
    var editSelectedObject = null;
    // 拖拽时鼠标位置与对象位置的偏移量，保证拖拽时对象不会"跳"
    var editDragOffset = { x: 0, y: 0 };
    // 是否正在拖拽中，与游戏的 isDragging 完全独立
    var editIsDragging = false;

    // ==================== EDITOR INPUT HANDLERS ====================

    // handleEditPointerDown(x, y) — 鼠标/触摸按下
    // 优先检测螺栓（因为螺栓在最上层）—— 调用 api.getBoltAt(x,y) 判断点击位置是否命中螺栓
    // 命中螺栓 → 记录选中对象、计算拖拽偏移、开启拖拽状态、弹出螺栓属性编辑面板
    // 未命中螺栓 → 检测零件 —— 调用 api.getPartAt(x,y)
    // 命中零件 → 同上逻辑，弹出零件属性编辑面板
    // 都未命中 → 取消选中，关闭属性编辑面板
    function handleEditPointerDown(x, y) {
        var state = api.getState();

        // Check bolts first (on top)
        var bolt = api.getBoltAt(x, y);
        if (bolt) {
            editSelectedObject = bolt;
            editDragOffset = { x: bolt.x - x, y: bolt.y - y };
            editIsDragging = true;
            showBoltEditMenu(bolt);
            return;
        }

        // Check parts
        var part = api.getPartAt(x, y);
        if (part) {
            editSelectedObject = part;
            editDragOffset = { x: part.x - x, y: part.y - y };
            editIsDragging = true;
            showPartEditMenu(part);
            return;
        }

        // Deselect
        editSelectedObject = null;
        if (typeof lib !== 'undefined' && lib.editMenu) {
            lib.editMenu.close();
        }
    }

    //  拖拽移动
    //两种拖拽策略：
    // 螺栓（通过 holeX !== undefined 识别）：遍历棋盘上所有孔洞，吸附到最近的孔洞。只有距离小于 HOLE_SIZE 时才生效，防止远距离跳跃
    // 零件（else 分支）：根据拖拽位置对齐到网格。用 Math.round 四舍五入到最近格子，Math.max(0, ...) 防止拖出棋盘左上边界
    function handleEditPointerMove(x, y) {
        if (!editIsDragging || !editSelectedObject) return;

        var state = api.getState();
        var holes = state.holes;
        var boardX = state.boardX;
        var boardY = state.boardY;
        var HOLE_SIZE = api.HOLE_SIZE;

        if (editSelectedObject.holeX !== undefined) {
            // It's a bolt — snap to nearest hole
            var nearestHole = null;
            var nearestDist = Infinity;

            for (var i = 0; i < holes.length; i++) {
                var hole = holes[i];
                var dist = Math.sqrt((x - hole.x) ** 2 + (y - hole.y) ** 2);
                if (dist < nearestDist) {
                    nearestDist = dist;
                    nearestHole = hole;
                }
            }

            if (nearestHole && nearestDist < HOLE_SIZE) {
                editSelectedObject.x = nearestHole.x;
                editSelectedObject.y = nearestHole.y;
                editSelectedObject.holeX = nearestHole.gridX;
                editSelectedObject.holeY = nearestHole.gridY;
            }
        } else {
            // It's a part — snap to grid
            var gridX = Math.round((x + editDragOffset.x - boardX - HOLE_SIZE / 2) / HOLE_SIZE);
            var gridY = Math.round((y + editDragOffset.y - boardY - HOLE_SIZE / 2) / HOLE_SIZE);

            editSelectedObject.gridX = Math.max(0, gridX);
            editSelectedObject.gridY = Math.max(0, gridY);
            editSelectedObject.x = boardX + HOLE_SIZE / 2 + editSelectedObject.gridX * HOLE_SIZE;
            editSelectedObject.y = boardY + HOLE_SIZE / 2 + editSelectedObject.gridY * HOLE_SIZE;
        }
    }
    //  鼠标/触摸松开
    function handleEditPointerUp(x, y) {
        // 结束拖拽状态
        editIsDragging = false;

        if (editSelectedObject) {
            // 如果有选中对象，调用 updateGameConfigFromState() 将运行时的位置变化同步回 gameConfig 配置数据
            updateGameConfigFromState();
        }
    }

    // ==================== EDIT MENUS ====================

    function showBoltEditMenu(bolt) {
        var state = api.getState();
        var bolts = state.bolts;
        var holes = state.holes;
        var currentLevelIndex = state.currentLevelIndex;
        var boltIndex = bolts.indexOf(bolt);

        if (typeof lib === 'undefined' || !lib.editMenu) return;

        // 调用平台 API 打开属性编辑器面板
        //onChange	用户修改值时的回调：同时更新运行时对象 (bolt.holeX) 和配置数据 (gameConfig.levels[...].bolts[...])
        //onCopy	复制按钮回调：在当前螺栓右侧 +1 位置创建新螺栓，然后重新加载关卡
        //onDelete	删除按钮回调：从配置中删除该螺栓，重新加载关卡，关闭面板
        lib.editMenu.open({
            name: 'Bolt ' + (boltIndex + 1),
            params: {
                'Position X': {
                    key: 'gameConfig.levels.' + currentLevelIndex + '.bolts.' + boltIndex + '.holeX',
                    type: 'number',
                    min: 0,
                    max: window.gameConfig.levels[currentLevelIndex].gridCols - 1,
                    step: 1,
                    onChange: function (value) {
                        bolt.holeX = value;
                        var hole = holes.find(function (h) { return h.gridX === value && h.gridY === bolt.holeY; });
                        if (hole) {
                            bolt.x = hole.x;
                        }
                        window.gameConfig.levels[currentLevelIndex].bolts[boltIndex].holeX = value;
                    }
                },
                'Position Y': {
                    key: 'gameConfig.levels.' + currentLevelIndex + '.bolts.' + boltIndex + '.holeY',
                    type: 'number',
                    min: 0,
                    max: window.gameConfig.levels[currentLevelIndex].gridRows - 1,
                    step: 1,
                    onChange: function (value) {
                        bolt.holeY = value;
                        var hole = holes.find(function (h) { return h.gridX === bolt.holeX && h.gridY === value; });
                        if (hole) {
                            bolt.y = hole.y;
                        }
                        window.gameConfig.levels[currentLevelIndex].bolts[boltIndex].holeY = value;
                    }
                }
            },
            onCopy: function () {
                var lvl = api.getState().currentLevelIndex;
                var newBolt = {
                    id: 'bolt_' + Date.now(),
                    holeX: Math.min(bolt.holeX + 1, window.gameConfig.levels[lvl].gridCols - 1),
                    holeY: bolt.holeY
                };
                window.gameConfig.levels[lvl].bolts.push(newBolt);
                api.loadLevel(lvl);
            },
            onDelete: function () {
                var lvl = api.getState().currentLevelIndex;
                window.gameConfig.levels[lvl].bolts.splice(boltIndex, 1);
                api.loadLevel(lvl);
                lib.editMenu.close();
            }
        });
    }

    function showPartEditMenu(part) {
        var state = api.getState();
        var parts = state.parts;
        var currentLevelIndex = state.currentLevelIndex;
        var partIndex = parts.indexOf(part);
        var levelParts = window.gameConfig.levels[currentLevelIndex].parts;
        var configPart = levelParts[partIndex];

        if (typeof lib === 'undefined' || !lib.editMenu) return;

        lib.editMenu.open({
            name: 'Part ' + (partIndex + 1),
            params: {
                'Type': {
                    key: 'gameConfig.levels.' + currentLevelIndex + '.parts.' + partIndex + '.type',
                    type: 'dropdown',
                    options: [
                        { label: 'Metal Small', value: 'metal_small' },
                        { label: 'Wood Medium', value: 'wood_medium' },
                        { label: 'Plastic Red', value: 'plastic_red' },
                        { label: 'Plastic Blue', value: 'plastic_blue' },
                        { label: 'Plastic Green', value: 'plastic_green' }
                    ],
                    onChange: function (value) {
                        part.type = value;
                        window.gameConfig.levels[currentLevelIndex].parts[partIndex].type = value;
                    }
                },
                'Layer': {
                    key: 'gameConfig.levels.' + currentLevelIndex + '.parts.' + partIndex + '.layer',
                    type: 'number',
                    min: 0,
                    max: 5,
                    step: 1,
                    onChange: function (value) {
                        part.layer = value;
                        window.gameConfig.levels[currentLevelIndex].parts[partIndex].layer = value;
                        api.getState().parts.sort(function (a, b) { return a.layer - b.layer; });
                    }
                }
            },
            onCopy: function () {
                var lvl = api.getState().currentLevelIndex;
                var newPart = Object.assign({}, configPart, { id: 'part_' + Date.now() });
                newPart.gridX = Math.min(newPart.gridX + 1, window.gameConfig.levels[lvl].gridCols - 2);
                window.gameConfig.levels[lvl].parts.push(newPart);
                api.loadLevel(lvl);
            },
            onDelete: function () {
                var lvl = api.getState().currentLevelIndex;
                window.gameConfig.levels[lvl].parts.splice(partIndex, 1);
                api.loadLevel(lvl);
                lib.editMenu.close();
            }
        });
    }

    // ==================== CONFIG SYNC ====================

    // 将运行时对象的位置写回 window.gameConfig 配置对象。这样拖拽结束后，配置数据保持最新。包装器的"保存"按钮读取的就是这个 gameConfig。
    function updateGameConfigFromState() {
        var state = api.getState();
        var levelConfig = window.gameConfig.levels[state.currentLevelIndex];

        state.bolts.forEach(function (bolt, i) {
            if (levelConfig.bolts[i]) {
                levelConfig.bolts[i].holeX = bolt.holeX;
                levelConfig.bolts[i].holeY = bolt.holeY;
            }
        });

        state.parts.forEach(function (part, i) {
            if (levelConfig.parts[i]) {
                levelConfig.parts[i].gridX = part.gridX;
                levelConfig.parts[i].gridY = part.gridY;
            }
        });
    }

    // ==================== EDITOR RENDERING ====================
    // 编辑器选中高亮渲染
    function renderEditorOverlay(ctx) {
        if (!editSelectedObject) return;

        var BOLT_SIZE = api.BOLT_SIZE;

        ctx.save();

        if (editSelectedObject.holeX !== undefined && editSelectedObject.width === undefined) {
            // Bolt selection highlight
            var bolt = editSelectedObject;
            ctx.strokeStyle = '#3498DB';
            ctx.lineWidth = 3;
            ctx.setLineDash([6, 3]);
            ctx.beginPath();
            ctx.arc(bolt.x, bolt.y, BOLT_SIZE / 2 + 8, 0, Math.PI * 2);
            ctx.stroke();
            ctx.setLineDash([]);
        } else if (editSelectedObject.width !== undefined) {
            // Part selection highlight
            var part = editSelectedObject;
            ctx.strokeStyle = '#3498DB';
            ctx.lineWidth = 4;
            ctx.setLineDash([8, 4]);
            ctx.strokeRect(
                part.x - 4,
                part.y + (part.offsetY || 0) - 4,
                part.width + 8,
                part.height + 8
            );
            ctx.setLineDash([]);
        }

        ctx.restore();
    }

    // ==================== PART EDITOR STATE ====================

    var partEditMode = false;
    var partEditIndex = -1;

    // 从 gameConfig.playArea 获取可摆放区域，所有定位基于此
    function getPlayArea() {
        if (api.getPlayArea) return api.getPlayArea();
        return { x: 0, y: 160, w: 720, h: 1030 }; // 兜底默认值
    }

    // Part preview positioning on canvas (动态获取，Part 居中于 playArea)
    function getPartPreviewCenter() {
        var state = api.getState();
        var cw = state.canvas ? state.canvas.width : api.CANVAS_WIDTH;
        var ch = state.canvas ? state.canvas.height : api.CANVAS_HEIGHT;
        var pa = getPlayArea();
        var cx = pa.x + pa.w / 2;
        var cy = pa.y + pa.h / 2;
        return { x: cx, y: cy, canvasW: cw, canvasH: ch };
    }
    // 从 gameConfig 读取螺丝孔半径，若未配置则默认 12
    function getScrewBoltRadius() {
        return (window.gameConfig && window.gameConfig.screwBoltRadius) || 12;
    }
    var SCREW_BOLT_RADIUS = getScrewBoltRadius();

    // ==================== PART EDITOR: ENTER / EXIT ====================

    function onPartEditEnter(partIndex) {
        console.log('[onPartEditEnter] called with partIndex=' + partIndex + ', setting partEditMode=true');
        partEditMode = true;
        partEditIndex = partIndex;
        unifiedPostRender._logCount = 0;
        renderPartEditor._logged = false;

        if (api.refreshGameParameters) {
            api.refreshGameParameters();
        }
        console.log('[Editor] Entered part edit mode, index:', partIndex);
    }

    function onPartEditExit() {
        partEditMode = false;
        partEditIndex = -1;
        console.log('[Editor] Exited part edit mode');
    }

    // ==================== PART EDITOR: EDIT MENU ====================

    function showPartEditMenu() {
        var part = api.getEditingPart();
        if (!part) return;
        if (typeof lib === 'undefined' || !lib.editMenu) return;

        var idx = partEditIndex;

        lib.editMenu.open({
            name: 'Part: ' + (part.id || 'unnamed'),
            params: {
                'ID': {
                    key: 'gameConfig.parts.' + idx + '.id',
                    type: 'text',
                    onChange: function (value) {
                        part.id = value;
                        // 刷新下拉框显示
                        api.refreshGameParameters();
                    }
                },
                'Shape Type': {
                    key: 'gameConfig.parts.' + idx + '.shapeType',
                    type: 'dropdown',
                    options: [
                        { label: 'Square', value: 'square' },
                        { label: 'Circle', value: 'circle' },
                        { label: 'Triangle', value: 'triangle' },
                        { label: 'L-Shape', value: 'L' },
                        { label: 'Irregular', value: 'irregular' }
                    ],
                    onChange: function (value) {
                        part.shapeType = value;
                    }
                },
                'Width (px)': {
                    key: 'gameConfig.parts.' + idx + '.w',
                    type: 'number',
                    min: 10,
                    max: 600,
                    step: 1,
                    onChange: function (value) {
                        part.w = value;
                    }
                },
                'Height (px)': {
                    key: 'gameConfig.parts.' + idx + '.h',
                    type: 'number',
                    min: 10,
                    max: 600,
                    step: 1,
                    onChange: function (value) {
                        part.h = value;
                    }
                }
            },
            onDelete: function () {
                // 删除当前 part
                var configParts = window.gameConfig.parts || [];
                configParts.splice(idx, 1);
                api.exitPartEditMode();
                api.refreshGameParameters();
                lib.editMenu.close();
            }
        });
    }

    // ==================== PART EDITOR: CANVAS RENDERING ====================

    function renderPartEditor(ctx) {
        SCREW_BOLT_RADIUS = getScrewBoltRadius();
        if (!partEditMode) {
            console.log('[renderPartEditor] SKIP: partEditMode is false');
            return;
        }

        var part = api.getEditingPart();
        if (!part) {
            console.log('[renderPartEditor] SKIP: getEditingPart() returned null/undefined');
            return;
        }

        var w = part.w || 160;
        var h = part.h || 160;
        var center = getPartPreviewCenter();
        var canvasW = center.canvasW;
        var canvasH = center.canvasH;
        
        // 调试日志（只打一次）
        if (!renderPartEditor._logged) {
            console.log('[renderPartEditor] canvasW=' + canvasW, 'canvasH=' + canvasH,
                'canvas.width=' + (api.getState().canvas ? api.getState().canvas.width : '?'),
                'canvas.height=' + (api.getState().canvas ? api.getState().canvas.height : '?'));
            renderPartEditor._logged = true;
        }
      
        var cx = center.x;
        var cy = center.y;
      
        var left = cx - w / 2;
        var top  = cy - h / 2;

        ctx.save();

        // 绘制完整背景（浅灰棋盘格，表示透明区域）
        ctx.fillStyle = '#2C3E50';
        ctx.fillRect(0, 0, canvasW, canvasH);

        // 棋盘格纹理（表示 part 外的空白区域）
        var gridSize = 20;
        ctx.fillStyle = '#34495E';
        for (var gy = 0; gy < canvasH; gy += gridSize * 2) {
            for (var gx = 0; gx < canvasW; gx += gridSize * 2) {
                ctx.fillRect(gx, gy, gridSize, gridSize);
                ctx.fillRect(gx + gridSize, gy + gridSize, gridSize, gridSize);
            }
        }

        // 标题
        ctx.fillStyle = '#ECF0F1';
        ctx.font = 'bold 24px Nunito, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'alphabetic';
        ctx.fillText('Part Editor', cx, 40);

        // 绘制 Part ID
        ctx.font = 'bold 20px Nunito, sans-serif';
        ctx.fillStyle = '#3498DB';
        ctx.fillText(part.id || 'unnamed', cx, top - 20);

        // 绘制 Part 区域：优先使用 partImgName 图片，无图片则回退到矩形
        var partImg = api.getImage ? api.getImage(part.partImgName) : null;
        if (partImg) {
            // 绘制图片（拉伸到 part 的 w×h）
            ctx.drawImage(partImg, left, top, w, h);
            // 图片外框（虚线，标识边界）
            ctx.strokeStyle = 'rgba(52, 152, 219, 0.6)';
            ctx.lineWidth = 2;
            ctx.setLineDash([6, 4]);
            ctx.strokeRect(left, top, w, h);
            ctx.setLineDash([]);
        } else {
            // 回退：绘制矩形区域（亮色背景）
            ctx.fillStyle = 'rgba(236, 240, 241, 0.85)';
            ctx.strokeStyle = '#3498DB';
            ctx.lineWidth = 3;
            ctx.beginPath();
            ctx.roundRect(left, top, w, h, 8);
            ctx.fill();
            ctx.stroke();
        }

        // 绘制十字参考线（part 中心）
        ctx.strokeStyle = 'rgba(52, 152, 219, 0.3)';
        ctx.lineWidth = 1;
        ctx.setLineDash([6, 4]);
        ctx.beginPath();
        ctx.moveTo(left, cy);
        ctx.lineTo(left + w, cy);
        ctx.moveTo(cx, top);
        ctx.lineTo(cx, top + h);
        ctx.stroke();
        ctx.setLineDash([]);

        // 绘制尺寸标注
        ctx.font = '14px Nunito, sans-serif';
        ctx.fillStyle = 'rgba(255,255,255,0.7)';
        ctx.textAlign = 'center';
        ctx.fillText(w + ' x ' + h + ' px', cx, top + h + 30);

        // 形状类型标签
        ctx.font = '13px Nunito, sans-serif';
        ctx.fillStyle = 'rgba(255,255,255,0.5)';
        ctx.fillText('Shape: ' + (part.shapeType || 'unknown'), cx, top + h + 50);

        // (螺丝孔已移至 Level 层级，PartPage 不再绘制螺丝孔)

        // 绘制可摆放区域边界（playArea：游戏中 Part 可放置的最大范围）
        var pa = getPlayArea();
        ctx.strokeStyle = 'rgba(230, 126, 34, 0.5)';
        ctx.lineWidth = 2;
        ctx.setLineDash([10, 6]);
        ctx.strokeRect(pa.x, pa.y, pa.w, pa.h);
        ctx.setLineDash([]);
        // 区域标注
        ctx.fillStyle = 'rgba(230, 126, 34, 0.6)';
        ctx.font = '12px Nunito, sans-serif';
        ctx.textAlign = 'left';
        ctx.fillText('Play Area (' + pa.w + ' x ' + pa.h + ')', pa.x + 6, pa.y + 16);

        // Canvas 尺寸描述
        ctx.fillStyle = 'rgba(255,255,255,0.5)';
        ctx.font = '13px Nunito, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('Canvas: ' + canvasW + ' x ' + canvasH + ' px', cx, canvasH - 54);

        // 底部操作提示
        ctx.fillStyle = 'rgba(255,255,255,0.6)';
        ctx.font = '16px Nunito, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('Part preview (screw holes managed at Level level)', cx, canvasH - 30);

        ctx.restore();
    }

    // ==================== PART EDITOR: INPUT HANDLERS ====================
    // (螺丝孔已移至 Level 层级，PartPage 现在是纯预览模式)

    function handlePartEditPointerDown(x, y) { }
    function handlePartEditPointerMove(x, y) { }
    function handlePartEditPointerUp(x, y) { }
    function handlePartEditContextMenu(x, y) { return false; }

    // ==================== UNIFIED INPUT DISPATCH ====================

    // 统一分发：根据 editorSubMode 决定走 part 编辑还是 level 编辑
    function unifiedPointerDown(x, y) {
        if (partEditMode) {
            handlePartEditPointerDown(x, y);
        } else {
            handleLevelEditPointerDown(x, y);
        }
    }

    function unifiedPointerMove(x, y) {
        if (partEditMode) {
            handlePartEditPointerMove(x, y);
        } else {
            handleLevelEditPointerMove(x, y);
        }
    }

    function unifiedPointerUp(x, y) {
        if (partEditMode) {
            handlePartEditPointerUp(x, y);
        } else {
            handleLevelEditPointerUp(x, y);
        }
    }

    function unifiedPostRender(ctx) {
        if (!unifiedPostRender._logCount) unifiedPostRender._logCount = 0;
        if (unifiedPostRender._logCount < 5) {
            console.log('[unifiedPostRender] partEditMode=' + partEditMode + ', partEditIndex=' + partEditIndex);
            unifiedPostRender._logCount++;
        }
        if (partEditMode) {
            renderPartEditor(ctx);
        } else {
            renderLevelEditor(ctx);
            renderEditorOverlay(ctx);
        }
    }

    // ==================== LEVEL EDITOR: CANVAS RENDERING ====================

    // 绘制某一层的所有 Part
    // isEditing: 是否是当前编辑层（显示选中高亮和标签）
    // editSelectedIdx: 编辑层中被选中的 Part 索引（仅 isEditing=true 时有效）
    function drawLayerParts(ctx, layer, pa, isEditing, editSelectedIdx) {
        var layerParts = layer.parts || [];
        for (var i = 0; i < layerParts.length; i++) {
            var lp = layerParts[i];
            var partDef = api.getPartDefById ? api.getPartDefById(lp.partId) : null;
            if (!partDef) {
                var placeholderW = 80, placeholderH = 80;
                var ppx = pa.x + lp.x - placeholderW / 2;
                var ppy = pa.y + lp.y - placeholderH / 2;
                ctx.fillStyle = 'rgba(231, 76, 60, 0.5)';
                ctx.fillRect(ppx, ppy, placeholderW, placeholderH);
                ctx.strokeStyle = '#E74C3C';
                ctx.lineWidth = 2;
                ctx.strokeRect(ppx, ppy, placeholderW, placeholderH);
                ctx.fillStyle = '#fff';
                ctx.font = '11px Nunito, sans-serif';
                ctx.textAlign = 'center';
                ctx.textBaseline = 'middle';
                ctx.fillText(lp.partId || '???', pa.x + lp.x, pa.y + lp.y);
                ctx.textBaseline = 'alphabetic';
                continue;
            }

            var pw = partDef.w || 160;
            var ph = partDef.h || 160;
            var centerX = pa.x + lp.x;
            var centerY = pa.y + lp.y;
            var rotation = (lp.rotation || 0) * Math.PI / 180;

            ctx.save();
            ctx.translate(centerX, centerY);
            ctx.rotate(rotation);

            var partImg = api.getImage ? api.getImage(partDef.partImgName) : null;
            if (partImg) {
                ctx.drawImage(partImg, -pw / 2, -ph / 2, pw, ph);
            } else {
                ctx.fillStyle = 'rgba(236, 240, 241, 0.7)';
                ctx.strokeStyle = 'rgba(52, 152, 219, 0.6)';
                ctx.lineWidth = 2;
                ctx.fillRect(-pw / 2, -ph / 2, pw, ph);
                ctx.strokeRect(-pw / 2, -ph / 2, pw, ph);
            }

            // (螺丝孔已移至 Level 层级，不在 Part 层绘制)

            // 选中高亮（仅编辑层）
            if (isEditing && i === editSelectedIdx) {
                ctx.strokeStyle = '#2ECC71';
                ctx.lineWidth = 3;
                ctx.setLineDash([8, 4]);
                ctx.strokeRect(-pw / 2 - 4, -ph / 2 - 4, pw + 8, ph + 8);
                ctx.setLineDash([]);
            }

            ctx.restore();

            // Part ID 标注
            if (isEditing) {
                ctx.fillStyle = 'rgba(255,255,255,0.8)';
            } else {
                ctx.fillStyle = 'rgba(255,255,255,0.4)';
            }
            ctx.font = 'bold 12px Nunito, sans-serif';
            ctx.textAlign = 'center';
            ctx.fillText(partDef.id, centerX, centerY - ph / 2 - 6);
        }
    }

    function renderLevelEditor(ctx) {
        SCREW_BOLT_RADIUS = getScrewBoltRadius();
        var state = api.getState();
        if (!state.canvas) return;

        var canvasW = state.canvas.width;
        var canvasH = state.canvas.height;

        // 获取 playArea
        var pa = getPlayArea();

        ctx.save();

        // 绘制 playArea 边界（橙色虚线）
        ctx.strokeStyle = 'rgba(230, 126, 34, 0.5)';
        ctx.lineWidth = 2;
        ctx.setLineDash([10, 6]);
        ctx.strokeRect(pa.x, pa.y, pa.w, pa.h);
        ctx.setLineDash([]);

        // playArea 标注
        ctx.fillStyle = 'rgba(230, 126, 34, 0.6)';
        ctx.font = '12px Nunito, sans-serif';
        ctx.textAlign = 'left';
        ctx.fillText('Play Area (' + pa.w + ' x ' + pa.h + ')', pa.x + 6, pa.y + 16);

        // 获取当前选中的层
        var layer = api.getEditingLayer ? api.getEditingLayer() : null;
        if (!layer) {
            // 没有选中层时，显示提示
            ctx.fillStyle = 'rgba(255,255,255,0.4)';
            ctx.font = '18px Nunito, sans-serif';
            ctx.textAlign = 'center';
            ctx.fillText('No layer selected', pa.x + pa.w / 2, pa.y + pa.h / 2);
            ctx.restore();
            return;
        }

        // ---- 按 zIndex 统一绘制所有可见层 ----
        var allLayers = api.getCurrentLevelLayers ? api.getCurrentLevelLayers() : [];
        var visibleIds = (window.gameConfig && window.gameConfig._editor && window.gameConfig._editor.visibleLayers)
            ? window.gameConfig._editor.visibleLayers : [];
        var editingIdx = (window.gameConfig && window.gameConfig._editor)
            ? parseInt(window.gameConfig._editor.currentLayer, 10) : -1;

        // 收集所有需要绘制的层（当前编辑层 + 勾选的其他层），按 zIndex 升序排列
        var drawList = [];
        for (var li = 0; li < allLayers.length; li++) {
            var isEdit = (li === editingIdx);
            // 未勾选的层不绘制（包括当前编辑层）
            if (visibleIds.indexOf(allLayers[li].id) < 0) continue;
            drawList.push({ layer: allLayers[li], idx: li, isEditing: isEdit });
        }
        drawList.sort(function (a, b) { return (a.layer.zIndex || 0) - (b.layer.zIndex || 0); });

        for (var si = 0; si < drawList.length; si++) {
            var item = drawList[si];
            if (item.isEditing) {
                // 当前编辑层：正常不透明，带选中高亮
                drawLayerParts(ctx, item.layer, pa, true, levelEditSelectedPart);
            } else {
                // 其他层：半透明预览
                ctx.save();
                ctx.globalAlpha = 0.35;
                drawLayerParts(ctx, item.layer, pa, false, -1);
                ctx.restore();
            }
        }

        // 左上角显示当前编辑层信息
        ctx.fillStyle = 'rgba(52, 152, 219, 0.8)';
        ctx.font = 'bold 14px Nunito, sans-serif';
        ctx.textAlign = 'left';
        ctx.fillText('Layer: ' + layer.id + '  zIndex: ' + (layer.zIndex ?? '?'), pa.x + 6, pa.y + 36);

        // ---- 绘制关卡级螺丝孔（最上层覆盖所有 Part） ----
        var levelHoles = api.getCurrentLevelHoles ? api.getCurrentLevelHoles() : [];
        var R = SCREW_BOLT_RADIUS;
        for (var hi = 0; hi < levelHoles.length; hi++) {
            var hole = levelHoles[hi];
            var hx = pa.x + hole.x;
            var hy = pa.y + hole.y;
            var isBolt = (hole.type === 'bolt');
            var isHoleSelected = (hi === levelEditSelectedHole);

            if (isBolt) {
                // bolt 类型：实心深灰圆 + 内圈（有螺丝）
                ctx.beginPath();
                ctx.arc(hx + 1, hy + 1, R + 1, 0, Math.PI * 2);
                ctx.fillStyle = 'rgba(0, 0, 0, 0.2)';
                ctx.fill();

                ctx.beginPath();
                ctx.arc(hx, hy, R, 0, Math.PI * 2);
                ctx.fillStyle = isHoleSelected ? 'rgba(52, 152, 219, 0.9)' : 'rgba(80, 80, 80, 0.9)';
                ctx.fill();
                ctx.strokeStyle = isHoleSelected ? '#2ECC71' : '#AAA';
                ctx.lineWidth = isHoleSelected ? 3 : 2;
                ctx.stroke();

                ctx.beginPath();
                ctx.arc(hx, hy, R - 4, 0, Math.PI * 2);
                ctx.fillStyle = 'rgba(0, 0, 0, 0.5)';
                ctx.fill();

                // 十字标记（螺丝头）
                ctx.strokeStyle = 'rgba(200, 200, 200, 0.6)';
                ctx.lineWidth = 1.5;
                ctx.beginPath();
                ctx.moveTo(hx - R + 5, hy);
                ctx.lineTo(hx + R - 5, hy);
                ctx.moveTo(hx, hy - R + 5);
                ctx.lineTo(hx, hy + R - 5);
                ctx.stroke();
            } else {
                // empty 类型：虚线圆圈 + 浅色半透明填充（空位）
                ctx.beginPath();
                ctx.arc(hx, hy, R, 0, Math.PI * 2);
                ctx.fillStyle = isHoleSelected ? 'rgba(46, 204, 113, 0.2)' : 'rgba(255, 255, 255, 0.1)';
                ctx.fill();
                ctx.setLineDash([4, 3]);
                ctx.strokeStyle = isHoleSelected ? '#2ECC71' : 'rgba(230, 126, 34, 0.8)';
                ctx.lineWidth = isHoleSelected ? 3 : 2;
                ctx.stroke();
                ctx.setLineDash([]);
            }

            // 选中高亮外框
            if (isHoleSelected) {
                ctx.beginPath();
                ctx.arc(hx, hy, R + 5, 0, Math.PI * 2);
                ctx.setLineDash([6, 3]);
                ctx.strokeStyle = '#2ECC71';
                ctx.lineWidth = 2;
                ctx.stroke();
                ctx.setLineDash([]);
            }

            // 孔 ID 标注
            ctx.fillStyle = isBolt ? 'rgba(255,255,255,0.6)' : 'rgba(230, 126, 34, 0.7)';
            ctx.font = '10px Nunito, sans-serif';
            ctx.textAlign = 'center';
            ctx.fillText(hole.id || ('hole_' + hi), hx, hy - R - 5);
        }

        // ---- 删除确认弹窗 ----
        if (deleteConfirm.visible) {
            // 半透明遮罩
            ctx.fillStyle = 'rgba(0, 0, 0, 0.5)';
            ctx.fillRect(0, 0, canvasW, canvasH);

            // 弹窗背景
            var dlgW = 320, dlgH = 150;
            var dlgX = (canvasW - dlgW) / 2;
            var dlgY = (canvasH - dlgH) / 2;
            ctx.fillStyle = '#2C3E50';
            ctx.strokeStyle = '#E74C3C';
            ctx.lineWidth = 2;
            // 圆角矩形
            var r = 12;
            ctx.beginPath();
            ctx.moveTo(dlgX + r, dlgY);
            ctx.lineTo(dlgX + dlgW - r, dlgY);
            ctx.quadraticCurveTo(dlgX + dlgW, dlgY, dlgX + dlgW, dlgY + r);
            ctx.lineTo(dlgX + dlgW, dlgY + dlgH - r);
            ctx.quadraticCurveTo(dlgX + dlgW, dlgY + dlgH, dlgX + dlgW - r, dlgY + dlgH);
            ctx.lineTo(dlgX + r, dlgY + dlgH);
            ctx.quadraticCurveTo(dlgX, dlgY + dlgH, dlgX, dlgY + dlgH - r);
            ctx.lineTo(dlgX, dlgY + r);
            ctx.quadraticCurveTo(dlgX, dlgY, dlgX + r, dlgY);
            ctx.closePath();
            ctx.fill();
            ctx.stroke();

            // 提示文字
            ctx.fillStyle = '#ECF0F1';
            ctx.font = 'bold 16px Nunito, sans-serif';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText('Delete this part?', dlgX + dlgW / 2, dlgY + 36);
            ctx.font = '13px Nunito, sans-serif';
            ctx.fillStyle = '#BDC3C7';
            ctx.fillText(deleteConfirm.partLabel, dlgX + dlgW / 2, dlgY + 62);

            // 按钮
            var btnW = 100, btnH = 36;
            var btnY = dlgY + dlgH - 52;
            var yesBtnX = dlgX + dlgW / 2 - btnW - 16;
            var noBtnX = dlgX + dlgW / 2 + 16;

            // Delete 按钮（红色）
            ctx.fillStyle = '#E74C3C';
            ctx.beginPath();
            ctx.roundRect(yesBtnX, btnY, btnW, btnH, 6);
            ctx.fill();
            ctx.fillStyle = '#fff';
            ctx.font = 'bold 14px Nunito, sans-serif';
            ctx.fillText('Delete', yesBtnX + btnW / 2, btnY + btnH / 2);

            // Cancel 按钮（灰色）
            ctx.fillStyle = '#7F8C8D';
            ctx.beginPath();
            ctx.roundRect(noBtnX, btnY, btnW, btnH, 6);
            ctx.fill();
            ctx.fillStyle = '#fff';
            ctx.fillText('Cancel', noBtnX + btnW / 2, btnY + btnH / 2);

            ctx.textBaseline = 'alphabetic';

            // 记录按钮区域供点击检测
            deleteConfirm.yesBtn = { x: yesBtnX, y: btnY, w: btnW, h: btnH };
            deleteConfirm.noBtn = { x: noBtnX, y: btnY, w: btnW, h: btnH };
        }

        ctx.restore();
    }

    // ==================== LEVEL EDITOR: STATE & INPUT ====================

    var levelEditSelectedPart = -1; // index into current layer's parts array
    var levelEditDragging = false;
    var levelEditDragOffset = { x: 0, y: 0 };

    // 删除确认弹窗状态
    var deleteConfirm = {
        visible: false,
        partIndex: -1,   // -1 = Part 删除, >= 0 时也可复用
        partLabel: '',
        deleteType: 'part', // 'part' 或 'hole'
        holeIndex: -1,
        // 按钮区域（由 render 计算）
        yesBtn: { x: 0, y: 0, w: 0, h: 0 },
        noBtn: { x: 0, y: 0, w: 0, h: 0 }
    };

    // 关卡级螺丝孔编辑状态
    var levelEditSelectedHole = -1; // index into level.holes
    var levelEditDraggingHole = false;
    var levelEditHoleDragOffset = { x: 0, y: 0 };

    // 在当前层中查找点击位置命中的 Part（返回 index，-1 表示未命中）
    function hitTestLayerPart(x, y) {
        var layer = api.getEditingLayer ? api.getEditingLayer() : null;
        if (!layer) return -1;

        var pa = getPlayArea();
        var layerParts = layer.parts || [];

        // 从上往下遍历（后绘制的在上面，优先选中）
        for (var i = layerParts.length - 1; i >= 0; i--) {
            var lp = layerParts[i];
            var partDef = api.getPartDefById ? api.getPartDefById(lp.partId) : null;
            var pw = partDef ? (partDef.w || 160) : 80;
            var ph = partDef ? (partDef.h || 160) : 80;
            var cx = pa.x + lp.x;
            var cy = pa.y + lp.y;
            var rotation = (lp.rotation || 0) * Math.PI / 180;

            // 将点击坐标变换到 part 的局部坐标系（考虑旋转）
            var dx = x - cx;
            var dy = y - cy;
            var cosR = Math.cos(-rotation);
            var sinR = Math.sin(-rotation);
            var localX = dx * cosR - dy * sinR;
            var localY = dx * sinR + dy * cosR;

            if (localX >= -pw / 2 && localX <= pw / 2 && localY >= -ph / 2 && localY <= ph / 2) {
                return i;
            }
        }
        return -1;
    }

    // 查找点击位置命中的关卡级螺丝孔（返回 index，-1 表示未命中）
    function hitTestLevelHole(x, y) {
        var holes = api.getCurrentLevelHoles ? api.getCurrentLevelHoles() : [];
        if (holes.length === 0) return -1;
        var pa = getPlayArea();
        var R = SCREW_BOLT_RADIUS;
        for (var i = holes.length - 1; i >= 0; i--) {
            var hx = pa.x + holes[i].x;
            var hy = pa.y + holes[i].y;
            var dist = Math.sqrt((x - hx) * (x - hx) + (y - hy) * (y - hy));
            if (dist < R + 5) return i;
        }
        return -1;
    }

    // 弹出关卡级螺丝孔的属性编辑面板
    function showLevelHoleEditMenu(holeIndex) {
        var holes = api.getCurrentLevelHoles ? api.getCurrentLevelHoles() : [];
        if (!holes[holeIndex]) return;
        if (typeof lib === 'undefined' || !lib.editMenu) return;

        var hole = holes[holeIndex];

        lib.editMenu.open({
            name: 'Hole: ' + (hole.id || 'hole_' + holeIndex),
            params: {
                'Hole ID': {
                    key: '_levelHole.id',
                    type: 'text',
                    value: hole.id || '',
                    onChange: function (value) { hole.id = value; }
                },
                'X': {
                    key: '_levelHole.x',
                    type: 'number',
                    value: hole.x,
                    onChange: function (value) { hole.x = Math.round(value); }
                },
                'Y': {
                    key: '_levelHole.y',
                    type: 'number',
                    value: hole.y,
                    onChange: function (value) { hole.y = Math.round(value); }
                },
                'Type': {
                    key: '_levelHole.type',
                    type: 'dropdown',
                    value: hole.type || 'bolt',
                    options: [
                        { label: 'Bolt (has screw)', value: 'bolt' },
                        { label: 'Empty (no screw)', value: 'empty' }
                    ],
                    onChange: function (value) { hole.type = value; }
                }
            },
            onDelete: function () {
                holes.splice(holeIndex, 1);
                levelEditSelectedHole = -1;
                lib.editMenu.close();
            }
        });
    }

    function handleLevelEditPointerDown(x, y) {
        // ---- 删除确认弹窗：拦截点击 ----
        if (deleteConfirm.visible) {
            var yb = deleteConfirm.yesBtn;
            if (x >= yb.x && x <= yb.x + yb.w && y >= yb.y && y <= yb.y + yb.h) {
                // 点击 Delete
                if (deleteConfirm.deleteType === 'hole') {
                    var holes2 = api.getCurrentLevelHoles ? api.getCurrentLevelHoles() : [];
                    if (holes2[deleteConfirm.holeIndex]) {
                        holes2.splice(deleteConfirm.holeIndex, 1);
                        if (levelEditSelectedHole === deleteConfirm.holeIndex) {
                            levelEditSelectedHole = -1;
                            if (typeof lib !== 'undefined' && lib.editMenu) lib.editMenu.close();
                        } else if (levelEditSelectedHole > deleteConfirm.holeIndex) {
                            levelEditSelectedHole--;
                        }
                    }
                } else {
                    var layer2 = api.getEditingLayer ? api.getEditingLayer() : null;
                    if (layer2 && layer2.parts && layer2.parts[deleteConfirm.partIndex]) {
                        layer2.parts.splice(deleteConfirm.partIndex, 1);
                        if (levelEditSelectedPart === deleteConfirm.partIndex) {
                            levelEditSelectedPart = -1;
                            if (typeof lib !== 'undefined' && lib.editMenu) lib.editMenu.close();
                        } else if (levelEditSelectedPart > deleteConfirm.partIndex) {
                            levelEditSelectedPart--;
                        }
                    }
                }
            }
            // 无论点 Delete 还是 Cancel 还是弹窗外部，都关闭弹窗
            deleteConfirm.visible = false;
            deleteConfirm.partIndex = -1;
            deleteConfirm.holeIndex = -1;
            return;
        }

        var pa = getPlayArea();

        // ---- 优先检测螺丝孔（孔在最上层） ----
        var holeHitIdx = hitTestLevelHole(x, y);
        if (holeHitIdx >= 0) {
            levelEditSelectedHole = holeHitIdx;
            levelEditDraggingHole = true;
            levelEditSelectedPart = -1;
            levelEditDragging = false;
            var holes = api.getCurrentLevelHoles ? api.getCurrentLevelHoles() : [];
            var hh = holes[holeHitIdx];
            levelEditHoleDragOffset = {
                x: (pa.x + hh.x) - x,
                y: (pa.y + hh.y) - y
            };
            showLevelHoleEditMenu(holeHitIdx);
            return;
        }

        // ---- 清除孔选中 ----
        levelEditSelectedHole = -1;
        levelEditDraggingHole = false;

        // ---- 检测层内 Part ----
        var layer = api.getEditingLayer ? api.getEditingLayer() : null;
        if (!layer) return;

        var hitIdx = hitTestLayerPart(x, y);

        if (hitIdx >= 0) {
            levelEditSelectedPart = hitIdx;
            levelEditDragging = true;

            var lp = layer.parts[hitIdx];
            levelEditDragOffset = {
                x: (pa.x + lp.x) - x,
                y: (pa.y + lp.y) - y
            };

            showLayerPartEditMenu(hitIdx);
        } else {
            // 点空白处：检查是否有待放置的 Hole
            var placingHoleType = (window.gameConfig && window.gameConfig._editor)
                ? window.gameConfig._editor.placingHoleType : '';
            var inPlayArea = x >= pa.x && x <= pa.x + pa.w && y >= pa.y && y <= pa.y + pa.h;

            if (placingHoleType && inPlayArea) {
                // 在关卡创建新的螺丝孔
                var holes = api.getCurrentLevelHoles ? api.getCurrentLevelHoles() : [];
                var holeId = 'hole_' + (holes.length + 1);
                // 避免 ID 重复
                var existingIds = holes.map(function(h) { return h.id; });
                var counter = holes.length + 1;
                while (existingIds.indexOf(holeId) >= 0) {
                    counter++;
                    holeId = 'hole_' + counter;
                }
                holes.push({
                    id: holeId,
                    x: Math.round(x - pa.x),
                    y: Math.round(y - pa.y),
                    type: placingHoleType
                });
                levelEditSelectedHole = holes.length - 1;
                showLevelHoleEditMenu(levelEditSelectedHole);
                return;
            }

            // 检查是否有待放置的 Part
            var placingId = (window.gameConfig && window.gameConfig._editor)
                ? window.gameConfig._editor.placingPartId : '';

            if (placingId && inPlayArea) {
                var newX = Math.round(x - pa.x);
                var newY = Math.round(y - pa.y);
                if (!layer.parts) layer.parts = [];
                layer.parts.push({
                    partId: placingId,
                    x: newX,
                    y: newY,
                    rotation: 0
                });
                levelEditSelectedPart = layer.parts.length - 1;
                showLayerPartEditMenu(levelEditSelectedPart);
            } else {
                // 取消选中
                levelEditSelectedPart = -1;
                levelEditDragging = false;
                if (typeof lib !== 'undefined' && lib.editMenu) {
                    lib.editMenu.close();
                }
            }
        }
    }

    function handleLevelEditPointerMove(x, y) {
        // ---- 孔拖拽 ----
        if (levelEditDraggingHole && levelEditSelectedHole >= 0) {
            var holes = api.getCurrentLevelHoles ? api.getCurrentLevelHoles() : [];
            var hole = holes[levelEditSelectedHole];
            if (!hole) return;
            var pa = getPlayArea();
            var newHX = x + levelEditHoleDragOffset.x - pa.x;
            var newHY = y + levelEditHoleDragOffset.y - pa.y;
            newHX = Math.max(0, Math.min(pa.w, newHX));
            newHY = Math.max(0, Math.min(pa.h, newHY));
            hole.x = Math.round(newHX);
            hole.y = Math.round(newHY);
            if (typeof lib !== 'undefined' && lib.editMenu && lib.editMenu.updateValue) {
                lib.editMenu.updateValue('_levelHole.x', hole.x);
                lib.editMenu.updateValue('_levelHole.y', hole.y);
            }
            return;
        }

        // ---- Part 拖拽 ----
        if (!levelEditDragging || levelEditSelectedPart < 0) return;

        var layer = api.getEditingLayer ? api.getEditingLayer() : null;
        if (!layer || !layer.parts[levelEditSelectedPart]) return;

        var pa = getPlayArea();
        var lp = layer.parts[levelEditSelectedPart];

        var newX = x + levelEditDragOffset.x - pa.x;
        var newY = y + levelEditDragOffset.y - pa.y;

        var partDef = api.getPartDefById ? api.getPartDefById(lp.partId) : null;
        var pw = partDef ? (partDef.w || 160) : 80;
        var ph = partDef ? (partDef.h || 160) : 80;
        // 计算旋转后的轴对齐包围盒尺寸
        var rotation = (lp.rotation || 0) * Math.PI / 180;
        var absCos = Math.abs(Math.cos(rotation));
        var absSin = Math.abs(Math.sin(rotation));
        var boundW = pw * absCos + ph * absSin;
        var boundH = pw * absSin + ph * absCos;
        newX = Math.max(boundW / 2, Math.min(pa.w - boundW / 2, newX));
        newY = Math.max(boundH / 2, Math.min(pa.h - boundH / 2, newY));

        lp.x = Math.round(newX);
        lp.y = Math.round(newY);

        if (typeof lib !== 'undefined' && lib.editMenu && lib.editMenu.updateValue) {
            lib.editMenu.updateValue('_layerPart.x', lp.x);
            lib.editMenu.updateValue('_layerPart.y', lp.y);
        }
    }

    function handleLevelEditPointerUp(x, y) {
        levelEditDragging = false;
        levelEditDraggingHole = false;
    }

    function handleLevelEditContextMenu(x, y) {
        // 如果弹窗已经显示，不再处理
        if (deleteConfirm.visible) return true;

        // 优先检测孔（孔在最上层）
        var holeHitIdx = hitTestLevelHole(x, y);
        if (holeHitIdx >= 0) {
            var holes = api.getCurrentLevelHoles ? api.getCurrentLevelHoles() : [];
            var hh = holes[holeHitIdx];
            var hLabel = hh ? (hh.id || 'hole_' + holeHitIdx) + ' (' + hh.type + ')' : '';
            deleteConfirm.visible = true;
            deleteConfirm.deleteType = 'hole';
            deleteConfirm.holeIndex = holeHitIdx;
            deleteConfirm.partIndex = -1;
            deleteConfirm.partLabel = hLabel;
            return true;
        }

        var hitIdx = hitTestLayerPart(x, y);
        if (hitIdx < 0) return false;

        var layer = api.getEditingLayer ? api.getEditingLayer() : null;
        if (!layer || !layer.parts[hitIdx]) return false;

        var lp = layer.parts[hitIdx];
        var partDef = api.getPartDefById ? api.getPartDefById(lp.partId) : null;
        var label = partDef ? partDef.id : (lp.partId || 'unknown');

        deleteConfirm.visible = true;
        deleteConfirm.deleteType = 'part';
        deleteConfirm.partIndex = hitIdx;
        deleteConfirm.holeIndex = -1;
        deleteConfirm.partLabel = label + ' (x:' + lp.x + ' y:' + lp.y + ')';
        return true;
    }

    // 弹出层内 Part 的属性编辑面板
    function showLayerPartEditMenu(partIndexInLayer) {
        var layer = api.getEditingLayer ? api.getEditingLayer() : null;
        if (!layer || !layer.parts[partIndexInLayer]) return;
        if (typeof lib === 'undefined' || !lib.editMenu) return;

        var lp = layer.parts[partIndexInLayer];
        var partDef = api.getPartDefById ? api.getPartDefById(lp.partId) : null;
        var partLabel = partDef ? partDef.id : (lp.partId || 'unknown');

        lib.editMenu.open({
            name: partLabel + ' (Layer: ' + layer.id + ')',
            params: {
                'Part ID': {
                    key: '_layerPart.partId',
                    type: 'text',
                    value: lp.partId,
                    onChange: function (value) {
                        lp.partId = value;
                    }
                },
                'X': {
                    key: '_layerPart.x',
                    type: 'number',
                    value: lp.x,
                    onChange: function (value) {
                        lp.x = Math.round(value);
                    }
                },
                'Y': {
                    key: '_layerPart.y',
                    type: 'number',
                    value: lp.y,
                    onChange: function (value) {
                        lp.y = Math.round(value);
                    }
                },
                'Rotation': {
                    key: '_layerPart.rotation',
                    type: 'number',
                    value: lp.rotation || 0,
                    onChange: function (value) {
                        lp.rotation = Math.round(value);
                    }
                }
            },
            onDelete: function () {
                layer.parts.splice(partIndexInLayer, 1);
                levelEditSelectedPart = -1;
                lib.editMenu.close();
            }
        });
    }

    // ==================== KEYBOARD: ARROW KEY NUDGE ====================

    function handleEditorKeyDown(key) {
        // 方向键微调选中的 Part 或 Hole 位置（每次 1px）
        var dx = 0, dy = 0;
        switch (key) {
            case 'ArrowUp':    dy = -1; break;
            case 'ArrowDown':  dy = 1;  break;
            case 'ArrowLeft':  dx = -1; break;
            case 'ArrowRight': dx = 1;  break;
            default: return false; // 非方向键，不处理
        }

        // 优先处理选中的 Hole
        if (levelEditSelectedHole >= 0) {
            var holes = api.getCurrentLevelHoles ? api.getCurrentLevelHoles() : [];
            var hole = holes[levelEditSelectedHole];
            if (hole) {
                hole.x += dx;
                hole.y += dy;
                if (typeof lib !== 'undefined' && lib.editMenu && lib.editMenu.updateValue) {
                    lib.editMenu.updateValue('_levelHole.x', hole.x);
                    lib.editMenu.updateValue('_levelHole.y', hole.y);
                }
                return true;
            }
        }

        // 处理选中的 Part
        if (levelEditSelectedPart >= 0) {
            var layer = api.getEditingLayer ? api.getEditingLayer() : null;
            if (layer && layer.parts && layer.parts[levelEditSelectedPart]) {
                var lp = layer.parts[levelEditSelectedPart];
                lp.x += dx;
                lp.y += dy;
                if (typeof lib !== 'undefined' && lib.editMenu && lib.editMenu.updateValue) {
                    lib.editMenu.updateValue('_layerPart.x', lp.x);
                    lib.editMenu.updateValue('_layerPart.y', lp.y);
                }
                return true;
            }
        }

        return false;
    }

    // ==================== EDITOR INITIALIZATION ====================

    // 编辑器初始化
    function onEditorInit() {
        // Show edit mode indicator
        var editIndicator = document.getElementById('edit-indicator');
        if (editIndicator) {
            editIndicator.classList.add('visible');
        }

        // Mute all audio by default in editor mode
        api.setMuted(true);

        // Create audio toggle button next to edit indicator
        createAudioToggleButton();

        // 添加右键菜单处理（用于删除螺丝孔）
        var state = api.getState();
        if (state.canvas) {
            state.canvas.addEventListener('contextmenu', function (e) {
                if (!partEditMode) return;
                e.preventDefault();
                var rect = state.canvas.getBoundingClientRect();
                var scaleX = state.canvas.width / rect.width;
                var scaleY = state.canvas.height / rect.height;
                var cx = (e.clientX - rect.left) * scaleX;
                var cy = (e.clientY - rect.top) * scaleY;
                handlePartEditContextMenu(cx, cy);
            });
        }

        console.log('[Editor] Level editor initialized (audio muted)');
    }

    // 创建音频开关按钮（嵌入编辑器工具条）
    function createAudioToggleButton() {
        var toolbar = document.getElementById('editor-toolbar');
        if (!toolbar) return;

        var btn = document.createElement('button');
        btn.id = 'editor-audio-toggle';
        btn.textContent = '🔇';
        btn.title = 'Toggle Audio';
        btn.style.cssText = [
            'background: rgba(0,0,0,0.3)',
            'color: #fff',
            'border: 1px solid rgba(255,255,255,0.4)',
            'border-radius: 12px',
            'padding: 2px 10px',
            'font-size: 16px',
            'cursor: pointer',
            'user-select: none',
            'line-height: 1.4',
            'transition: background 150ms ease'
        ].join(';');

        btn.addEventListener('click', function (e) {
            e.stopPropagation();
            var muted = api.isMuted();
            api.setMuted(!muted);
            btn.textContent = muted ? '🔊' : '🔇';
            btn.style.background = muted ? 'rgba(255,255,255,0.25)' : 'rgba(0,0,0,0.3)';
        });

        toolbar.appendChild(btn);
    }

    // ==================== REGISTER HOOKS ====================

    console.log('[Editor IIFE] About to register hooks...');
    try {
        api.hooks.onInit = onEditorInit;
        api.hooks.onPointerDown = unifiedPointerDown;
        api.hooks.onPointerMove = unifiedPointerMove;
        api.hooks.onPointerUp = unifiedPointerUp;
        api.hooks.onPostRender = unifiedPostRender;
        api.hooks.onPartEditEnter = onPartEditEnter;
        api.hooks.onPartEditExit = onPartEditExit;
        api.hooks.onContextMenu = function (x, y) {
            if (partEditMode) return handlePartEditContextMenu(x, y);
            // LevelPage: 右键点击 Part/Hole 弹出删除确认
            return handleLevelEditContextMenu(x, y);
        };
        api.hooks.onKeyDown = function (key) {
            return handleEditorKeyDown(key);
        };
        console.log('[Editor IIFE] Hooks registered successfully');
    } catch (e) {
        console.error('[Editor IIFE] Hook registration FAILED:', e);
    }

    console.log('[Editor] Editor module loaded, hooks registered');
})();
