/**
 * vtableDataConverter.js
 *
 * Converts ReportTable DataSource[][] (2D cell matrix) into VTable's
 * { records, columns } format for use with @ohos/vtable ListTable.
 */

/**
 * Normalize a color string to CSS-compatible format.
 * Supports:
 *   - 6-digit hex  #RRGGBB  → passed as-is (valid CSS)
 *   - 8-digit hex  #AARRGGBB (Android / iOS format) → converted to rgba(R,G,B,A)
 *   - Other strings (rgba, named, etc.) → passed as-is
 *
 * @param {string|*} color
 * @returns {string|*}
 */
function normalizeColor(color) {
    if (!color || typeof color !== 'string') return color;
    const raw = color.startsWith('#') ? color.slice(1) : color;
    if (raw.length === 8 && /^[0-9a-fA-F]{8}$/.test(raw)) {
        // AARRGGBB → rgba()
        const a = (parseInt(raw.slice(0, 2), 16) / 255).toFixed(3);
        const r = parseInt(raw.slice(2, 4), 16);
        const g = parseInt(raw.slice(4, 6), 16);
        const b = parseInt(raw.slice(6, 8), 16);
        return 'rgba(' + r + ',' + g + ',' + b + ',' + a + ')';
    }
    return color; // 6-digit hex or other formats are already valid CSS
}

/**
 * Map textAlignment enum to VTable textAlign string.
 * @param {0|1|2} alignment
 * @returns {'left'|'center'|'right'}
 */
function mapTextAlign(alignment) {
    switch (alignment) {
        case 1: return 'center';
        case 2: return 'right';
        default: return 'left';
    }
}

/**
 * Estimate rendered text width in px without a canvas.
 * CJK/fullwidth glyphs occupy ~1em; latin letters/digits ~0.55em.
 * A flat 0.65-per-char multiplier under-estimates pure-Chinese titles by ~35%,
 * which used to make lock-icon columns narrower than text + icon.
 * @param {string} text
 * @param {number} fontSize
 * @returns {number}
 */
function estimateTextWidth(text, fontSize) {
    if (!text) return 0;
    let width = 0;
    for (const ch of String(text)) {
        width += ch.charCodeAt(0) > 0x2e7f ? fontSize : fontSize * 0.55;
    }
    return width;
}

/**
 * Build VTable column style from a DataSource cell (typically header row).
 * @param {object} cell - A single DataSource cell object.
 * @param {object} itemConfig - Global itemConfig defaults.
 * @param {boolean} [isHeaderStyle=true] - true: column.headerStyle, applied to
 *   the header row which IS this cell (cell.textColor stays). false:
 *   column.style, applied to ALL body cells of the column.
 * @returns {object} VTable style object for the column.
 */
function buildColumnStyle(cell, itemConfig, isHeaderStyle = true) {
    const style = {};
    const fontSize = cell.fontSize ?? itemConfig?.fontSize ?? 14;
    // Body column style must NOT inherit the header cell's textColor: in
    // multi-header tables (e.g. management 对象*对象 matrix) row-0 cells can be
    // clickable (blue), and column.style.color would paint every
    // natively-rendered body cell of that column blue — including lower header
    // rows rendered as body records (metric names) and empty values. iOS/Android
    // apply textColor strictly per cell; per-cell body colors already come from
    // customCellStyleArrangement, and the global default falls back to theme
    // bodyStyle (itemConfig.textColor ?? '#222222').
    const textColor = isHeaderStyle
        ? normalizeColor(cell.textColor ?? itemConfig?.textColor)
        : normalizeColor(itemConfig?.textColor);
    // NOTE: bgColor is intentionally NOT set on column.style.
    // Setting it here would override per-cell customCellStyleArrangement bgColor entries,
    // because column.style takes priority over customCellStyle in VTable.
    // Background color is applied via theme.defaultStyle/bodyStyle/headerStyle instead,
    // where per-cell customCellStyle correctly overrides it.
    const textAlign = mapTextAlign(cell.textAlignment ?? itemConfig?.textAlignment ?? 0);
    const isBold = cell.isOverstriking ?? itemConfig?.isOverstriking ?? false;

    style.fontSize = fontSize;
    if (textColor) style.color = textColor;
    style.textAlign = textAlign;
    // NOTE: fontWeight is intentionally NOT set on column.style.
    // column.style takes priority over customCellStyle/customCellStyleArrangement in VTable,
    // so setting it here would prevent per-cell isOverstriking overrides from working.
    // fontWeight is applied exclusively via customCellStyleArrangement (see buildCellStyleArrangements).
    // Compute vertical padding so that the cell content respects minHeight while
    // keeping the text vertically centered. Total vertical padding equals
    // minHeight - fontSize - 3, split evenly between top and bottom.
    const minHeight = itemConfig?.__minHeight ?? 40;
    const vertPad = Math.max(0, Math.floor(Math.max(0, minHeight - fontSize - 3) / 2));
    style.padding = [vertPad, cell.textPaddingHorizontal ?? itemConfig?.textPaddingHorizontal ?? 12];
    style.autoWrapText = true;
    style.lineBreakMode = 'normal';

    return style;
}

/**
 * Build per-cell custom style metadata stored in the record.
 * This is used by customLayout to render special features.
 * @param {object} cell - A single DataSource cell object.
 * @returns {object} Metadata object for custom rendering.
 */
function buildCellMeta(cell, itemConfig) {
    const meta = {
        title: cell.title ?? '',
        keyIndex: cell.keyIndex ?? 0,
    };

    // Basic text styling — merge with itemConfig defaults so vtable_util.js
    // customRender doesn't need a separate itemConfig reference.
    const fontSize = cell.fontSize ?? itemConfig?.fontSize;
    const textColor = normalizeColor(cell.textColor ?? itemConfig?.textColor);
    const isOverstriking = cell.isOverstriking ?? itemConfig?.isOverstriking ?? false;
    const padH = cell.textPaddingHorizontal ?? itemConfig?.textPaddingHorizontal ?? 12;

    if (fontSize != null) meta.fontSize = fontSize;
    if (textColor) meta.textColor = textColor;
    if (cell.backgroundColor != null) meta.backgroundColor = normalizeColor(cell.backgroundColor);
    if (cell.textAlignment != null) meta.textAlign = mapTextAlign(cell.textAlignment);
    else if (itemConfig?.textAlignment != null) meta.textAlign = mapTextAlign(itemConfig.textAlignment);
    if (isOverstriking) meta.fontWeight = 'bold';
    // Always store padding so customRender can use it
    meta.textPaddingHorizontal = cell.textPaddingLeft != null || cell.textPaddingRight != null
        ? padH  // use default as fallback when left/right are set separately
        : padH;
    if (cell.textPaddingLeft != null) meta.textPaddingLeft = cell.textPaddingLeft;
    if (cell.textPaddingRight != null) meta.textPaddingRight = cell.textPaddingRight;

    // Special features — merge itemConfig defaults into progressStyle
    if (cell.progressStyle) {
        const icPs = itemConfig?.progressStyle ?? {};
        meta.progressStyle = {
            height:          cell.progressStyle.height           ?? icPs.height          ?? 20,
            cornerRadius:    cell.progressStyle.cornerRadius     ?? icPs.cornerRadius    ?? 1,
            marginHorizontal:cell.progressStyle.marginHorizontal ?? icPs.marginHorizontal ?? 8,
            startRatio:      cell.progressStyle.startRatio       ?? 0,
            endRatio:        cell.progressStyle.endRatio         ?? 0,
            colors:          (cell.progressStyle.colors ?? []).map(normalizeColor),
        };
        // antsLineStyle — only inherit from itemConfig if cell explicitly sets antsLineStyle.
        // If cell has no antsLineStyle, do NOT apply itemConfig default (per spec).
        const cellAnts = cell.progressStyle.antsLineStyle;
        if (cellAnts) {
            const icAnts = icPs.antsLineStyle || {};
            // cellAnts overrides icAnts defaults
            const mergedAnts = Object.assign({}, icAnts, cellAnts);
            meta.progressStyle.antsLineStyle = {
                color:           normalizeColor(mergedAnts.color           ?? '#222222'),
                lineWidth:       mergedAnts.lineWidth        ?? 1,
                lineDashPattern: mergedAnts.lineDashPattern  ?? [4, 2],
                lineRatio:       mergedAnts.lineRatio        ?? 0,
            };
        }
    }
    if (cell.floatIcon) meta.floatIcon = cell.floatIcon;
    if (cell.extraText) meta.extraText = cell.extraText;
    if (cell.isForbidden) meta.isForbidden = true;
    if (cell.boxLineColor) meta.boxLineColor = normalizeColor(cell.boxLineColor);
    if (cell.classificationLinePosition != null) {
        meta.classificationLinePosition = cell.classificationLinePosition;
        // Resolve color: cell > itemConfig > built-in default (resolved in vtable_util.js)
        const clColor = cell.classificationLineColor ?? itemConfig?.classificationLineColor;
        if (clColor) meta.classificationLineColor = normalizeColor(clColor);
    }
    if (cell.richText) {
        // Deep-copy + normalize per-segment colors: richText styles may carry
        // #AARRGGBB (Android/iOS native format) colors, which the CSS-based
        // WebView would parse as #RRGGBBAA (green-shifted). Convert them to
        // rgba() like every other color channel (normalizeColor passes
        // non-8-digit-hex values through unchanged).
        meta.richText = cell.richText.map(function (seg) {
            if (!seg || !seg.style) return seg;
            var st = Object.assign({}, seg.style);
            if (st.textColor != null) st.textColor = normalizeColor(st.textColor);
            if (st.backgroundColor != null) st.backgroundColor = normalizeColor(st.backgroundColor);
            if (st.borderColor != null) st.borderColor = normalizeColor(st.borderColor);
            return Object.assign({}, seg, { style: st });
        });
    }
    if (cell.gradient) meta.gradient = cell.gradient;
    if (cell.icon) meta.icon = cell.icon;
    if (cell.lineBreakMode) meta.lineBreakMode = cell.lineBreakMode;

    return meta;
}

/**
 * Compute merged cells from keyIndex (matching iOS generateMergeRange logic).
 *
 * iOS merging logic:
 * - SameRowLength: consecutive cells in the same row with same keyIndex → horizontal merge
 * - SameColumnLength: consecutive cells in the same column with same keyIndex → vertical merge
 *
 * VTable customMergeCell array format:
 *   [{ range: { start: { col, row }, end: { col, row } }, text: '...' }]
 *
 * VTable row indices: row 0 is first header row, body rows start at headerRowCount.
 *
 * @param {Array<Array<object>>} dataSource - Full 2D data matrix.
 * @param {number} headerRowCount - Number of header rows.
 * @returns {Array<object>} Array of VTable merge rules.
 */
function computeMergedCells(dataSource, headerRowCount) {
    if (!dataSource || dataSource.length === 0) return [];

    const rowCount = dataSource.length;
    const colCount = dataSource[0]?.length ?? 0;
    if (colCount === 0) return [];

    const used = Array.from({ length: rowCount }, () => new Array(colCount).fill(false));
    const mergedCells = [];

    for (let rowIdx = 0; rowIdx < rowCount; rowIdx++) {
        for (let colIdx = 0; colIdx < colCount; colIdx++) {
            if (used[rowIdx][colIdx]) continue;

            const cell = dataSource[rowIdx]?.[colIdx];
            if (!cell) continue;

            const keyIndex = cell.keyIndex;
            if (keyIndex == null) continue;

            // Horizontal span: consecutive cells in same row with same keyIndex
            let horSpan = 1;
            for (let c = colIdx + 1; c < colCount; c++) {
                const neighbor = dataSource[rowIdx]?.[c];
                if (neighbor && neighbor.keyIndex === keyIndex && !used[rowIdx][c]) {
                    horSpan++;
                } else {
                    break;
                }
            }

            // Vertical span: consecutive rows where ALL cols in horSpan have same keyIndex
            let verSpan = 1;
            for (let r = rowIdx + 1; r < rowCount; r++) {
                let allMatch = true;
                for (let c = colIdx; c < colIdx + horSpan; c++) {
                    const neighbor = dataSource[r]?.[c];
                    if (!neighbor || neighbor.keyIndex !== keyIndex || used[r][c]) {
                        allMatch = false;
                        break;
                    }
                }
                if (allMatch) {
                    verSpan++;
                } else {
                    break;
                }
            }

            if (horSpan > 1 || verSpan > 1) {
                for (let r = rowIdx; r < rowIdx + verSpan; r++) {
                    for (let c = colIdx; c < colIdx + horSpan; c++) {
                        used[r][c] = true;
                    }
                }

                mergedCells.push({
                    range: {
                        start: { col: colIdx, row: rowIdx },
                        end: { col: colIdx + horSpan - 1, row: rowIdx + verSpan - 1 },
                    },
                    text: cell.title ?? '',
                });
            }
        }
    }

    return mergedCells;
}

/**
 * Generate per-cell style arrangements for VTable.
 * Uses customCellStyle (style definitions) + customCellStyleArrangement (cell→style mapping).
 * DataSource per-cell styles (backgroundColor, textColor, fontSize, etc.) override column defaults.
 *
 * @param {Array<Array<object>>} dataSource - Full 2D data matrix.
 * @param {object} itemConfig - Global default config.
 * @returns {{ customCellStyle: Array, customCellStyleArrangement: Array }}
 */
function buildCellStyleArrangements(dataSource, itemConfig) {
    const customCellStyle = [];
    const customCellStyleArrangement = [];
    const styleCache = new Map();

    const minHeight = itemConfig?.__minHeight ?? 40;
    const defaultFontSize = itemConfig?.fontSize ?? 14;

    // Precompute per-column bold default from the header row (row 0).
    // Body cells without explicit isOverstriking inherit the header cell's setting.
    // NOTE: fontWeight is NOT set in column.style (column.style > customCellStyle in VTable),
    // so ALL fontWeight must come from customCellStyleArrangement entries.
    const colCount = dataSource[0]?.length ?? 0;
    const colDefaultBold = [];
    for (let c = 0; c < colCount; c++) {
        const headerCell = dataSource[0]?.[c] ?? {};
        colDefaultBold[c] = !!(headerCell.isOverstriking ?? itemConfig?.isOverstriking ?? false);
    }

    for (let rowIdx = 0; rowIdx < dataSource.length; rowIdx++) {
        const row = dataSource[rowIdx];
        if (!row) continue;

        for (let colIdx = 0; colIdx < row.length; colIdx++) {
            const cell = row[colIdx];
            if (!cell) continue;

            const cellStyle = {};
            let hasOverride = false;

            if (cell.backgroundColor != null) {
                cellStyle.bgColor = normalizeColor(cell.backgroundColor);
                hasOverride = true;
            }
            if (cell.textColor != null) {
                cellStyle.color = normalizeColor(cell.textColor);
                hasOverride = true;
            }
            if (cell.fontSize != null) {
                cellStyle.fontSize = cell.fontSize;
                hasOverride = true;
            }
            // Effective bold: cell explicit setting > column header default > itemConfig default.
            // Emit 'bold' for any bold cell; no need to emit 'normal' since VTable DEFAULT is normal.
            const effectiveBold = cell.isOverstriking != null ? !!cell.isOverstriking : colDefaultBold[colIdx];
            if (effectiveBold) {
                cellStyle.fontWeight = 'bold';
                hasOverride = true;
            }
            if (cell.textAlignment != null) {
                cellStyle.textAlign = mapTextAlign(cell.textAlignment);
                hasOverride = true;
            }
            if (cell.textPaddingHorizontal != null) {
                const fs = cell.fontSize ?? defaultFontSize;
                const vertPad = Math.max(0, Math.floor((minHeight - fs - 3) / 2));
                cellStyle.padding = [vertPad, cell.textPaddingHorizontal];
                hasOverride = true;
            }

            if (!hasOverride) continue;

            const styleKey = JSON.stringify(cellStyle);
            let styleId;
            if (styleCache.has(styleKey)) {
                styleId = styleCache.get(styleKey);
            } else {
                styleId = `cs_${customCellStyle.length}`;
                styleCache.set(styleKey, styleId);
                customCellStyle.push({ id: styleId, style: cellStyle });
            }

            customCellStyleArrangement.push({
                cellPosition: { col: colIdx, row: rowIdx },
                customStyleId: styleId,
            });
        }
    }

    return { customCellStyle, customCellStyleArrangement };
}

/**
 * Convert DataSource[][] to VTable format.
 *
 * @param {Array<Array<object>>} dataSource - 2D array of DataSource cells.
 * @param {object} options
 * @returns {{ records, columns, mergedCells, customCellStyle, customCellStyleArrangement }}
 */
export function convertDataSourceToVTable(dataSource, options = {}) {
    if (!dataSource || dataSource.length === 0) {
        return { records: [], columns: [], mergedCells: [], customCellStyle: [], customCellStyleArrangement: [] };
    }

    const {
        frozenRows = 1,
        itemConfig = {},
        columnsWidthMap = {},
        minWidth = 50,
        maxWidth = 120,
        frozenColumns = 0,
        permutable = false,
        frozenAbility = {},
        ignoreLocks = [],
        lineColor,
    } = options;

    const colCount = dataSource[0]?.length ?? 0;
    // VTable ListTable can show a single header row built from columns.title.
    // When frozenRows > 0, dataSource[0] becomes the VTable header row (frozen).
    // When frozenRows === 0, dataSource[0] is rendered as the first body row and
    // no rows are frozen, matching iOS/Android behavior.
    const showHeader = frozenRows > 0;
    const headerRowCount = showHeader ? 1 : 0;

    // Pre-compute which columns are covered (non-anchor) in the first header row (row 0).
    // Covered columns in merged header cells should NOT show lock icons.
    const headerCoveredCols = new Set();
    if (dataSource[0]) {
        const headerRow0 = dataSource[0];
        let hc = 0;
        while (hc < colCount) {
            const hCell = headerRow0[hc];
            if (!hCell || hCell.keyIndex == null) { hc++; continue; }
            const hKeyIndex = hCell.keyIndex;
            let hSpan = 1;
            while (hc + hSpan < colCount) {
                const hn = headerRow0[hc + hSpan];
                if (hn && hn.keyIndex === hKeyIndex) hSpan++;
                else break;
            }
            for (let s = 1; s < hSpan; s++) headerCoveredCols.add(hc + s);
            hc += hSpan;
        }
    }

    const ignoreLocksSet = new Set((ignoreLocks || []).map(i => i - 1));

    // Pre-fill lock info from frozenAbility/permutable (before merge propagation).
    const headerLockPropagation = new Map();
    for (let colIdx = 0; colIdx < colCount; colIdx++) {
        const isPermanentlyFrozen = colIdx < frozenColumns;
        const isIgnored = ignoreLocksSet.has(colIdx);
        if (isPermanentlyFrozen || isIgnored) continue;
        if (frozenAbility && frozenAbility[String(colIdx)] != null) {
            headerLockPropagation.set(colIdx, { showLock: true, isLocked: !!frozenAbility[String(colIdx)].locked });
        } else if (permutable) {
            headerLockPropagation.set(colIdx, { showLock: true, isLocked: false });
        }
    }

    // --- Compute merged cells (before records so we can clear non-anchor covered cells) ---
    const mergedCells = computeMergedCells(dataSource, headerRowCount);

    // Propagate frozenAbility/permutable lock info from covered columns to anchor columns
    // for horizontal header merges (matches iOS behavior).
    // iOS iterates all frozenAbility keys and copies values within the merge range to startY,
    // so later keys overwrite earlier ones. We do the same: iterate left-to-right so the
    // rightmost column's lockInfo wins (same as NSDictionary key iteration order in iOS).
    for (const mc of mergedCells) {
        const { start, end } = mc.range;
        if (start.row !== 0 || start.col === end.col) continue;
        for (let c = start.col; c <= end.col; c++) {
            if (headerLockPropagation.has(c)) {
                headerLockPropagation.set(start.col, headerLockPropagation.get(c));
            }
        }
    }

    // --- Build columns ---
    const columns = [];
    for (let colIdx = 0; colIdx < colCount; colIdx++) {
        const headerCell = showHeader ? (dataSource[0]?.[colIdx] ?? {}) : {};
        const colWidthConfig = columnsWidthMap[String(colIdx)];

        // Lock icons are shown on the first row (VTable header when frozenRows>0,
        // or the first body row when frozenRows=0). Covered columns in horizontal
        // merges of the first row must NOT display a lock icon.
        let lockInfo = null;
        const isPermanentlyFrozen = colIdx < frozenColumns;
        const isIgnored = ignoreLocksSet.has(colIdx);
        const isHeaderCovered = headerCoveredCols.has(colIdx);
        if (!isPermanentlyFrozen && !isIgnored && !isHeaderCovered) {
            if (headerLockPropagation.has(colIdx)) {
                lockInfo = headerLockPropagation.get(colIdx);
            }
        }

        const colMaxWidth = colWidthConfig?.maxWidth ?? maxWidth;
        const colMinWidth = Math.min(colWidthConfig?.minWidth ?? minWidth, colMaxWidth);

        const column = {
            field: String(colIdx),
            title: showHeader ? (headerCell.title ?? '') : '',
            // 'auto': VTable calculates width based on content, clamped by min/max
            width: 'auto',
            minWidth: colMinWidth,
            maxWidth: colMaxWidth,
            style: buildColumnStyle(headerCell, itemConfig, false),
            headerStyle: buildColumnStyle(headerCell, itemConfig),
            // Disable interaction effects
            disableHover: true,
            disableSelect: true,
            disableHeaderHover: true,
            disableHeaderSelect: true,
        };

        if (lockInfo) {
            column.__lockInfo = lockInfo;
        }
        // Mark permanently frozen columns (frozenColumns) so the native lock toggle
        // can keep them frozen when a locked column is unlocked (matches Android/iOS).
        if (isPermanentlyFrozen) {
            column.__permanentlyFrozen = true;
        }

        columns.push(column);
    }

    // Build set of non-anchor merged cell positions (row_col) to avoid text overlap.
    // VTable renders merged cell content via customMergeCell; underlying cells must be empty.
    const mergedCoveredSet = new Set();
    for (const mc of mergedCells) {
        const { start, end } = mc.range;
        for (let r = start.row; r <= end.row; r++) {
            for (let c = start.col; c <= end.col; c++) {
                if (r !== start.row || c !== start.col) {
                    mergedCoveredSet.add(`${r}_${c}`);
                }
            }
        }
    }

    // Aggregate classificationLine from all cells in each merged range into the anchor cell.
    // This handles vertical/horizontal merges where classificationLine may be on covered cells.
    const mergedAnchorClassif = new Map(); // key: "rowIdx_colIdx", value: { pos, color }
    for (const mc of mergedCells) {
        const { start, end } = mc.range;
        let combinedPos = 0;
        let combinedColor = null;
        for (let r = start.row; r <= end.row; r++) {
            for (let c = start.col; c <= end.col; c++) {
                const mcCell = dataSource[r]?.[c];
                if (!mcCell) continue;
                if (mcCell.classificationLinePosition) combinedPos |= mcCell.classificationLinePosition;
                if (!combinedColor) combinedColor = mcCell.classificationLineColor || itemConfig?.classificationLineColor || null;
            }
        }
        if (combinedPos > 0) {
            mergedAnchorClassif.set(`${start.row}_${start.col}`, { pos: combinedPos, color: combinedColor });
        }
    }

    // Store __headerMeta in each column so vtable_util.js can draw classificationLine
    // for header rows (where getRecordByCell returns null).
    for (let colIdx = 0; colIdx < colCount; colIdx++) {
        const hMetaArr = [];
        for (let rowIdx = 0; rowIdx < headerRowCount; rowIdx++) {
            const hCell = dataSource[rowIdx]?.[colIdx] ?? {};
            const isCoveredH = mergedCoveredSet.has(`${rowIdx}_${colIdx}`);
            if (isCoveredH) {
                // Covered header cells must keep keyIndex: native rebuildMergedCells
                // (after spliceData expand/collapse) rebuilds the whole customMergeCell
                // array and needs the FULL header-row keyIndex grid — anchor AND covered
                // cells — to recompute horizontal spans. Pushing null here drops all
                // header merges and the header renders unmerged (issue 71108447).
                // Mirrors body rows, where covered cells keep { title: '', keyIndex }.
                hMetaArr.push(hCell.keyIndex != null ? { keyIndex: hCell.keyIndex } : null);
            } else {
                const hm = { classificationLinePosition: 0, classificationLineColor: null };
                if (hCell.classificationLinePosition) hm.classificationLinePosition = hCell.classificationLinePosition;
                const clColor = hCell.classificationLineColor ?? itemConfig?.classificationLineColor;
                if (clColor) hm.classificationLineColor = normalizeColor(clColor);
                // Header cell icon (e.g. management summary sort indicator) — the VTable
                // header row is built from columns, so cell-level icon metadata would
                // otherwise be dropped. vtable_util.js draws it in the header branch.
                if (hCell.icon) hm.icon = hCell.icon;
                // Header cell extra-text badge (e.g. fiscal-calendar tag on the dimension
                // corner cell) — dropped for the same reason as icon above.
                if (hCell.extraText) hm.extraText = hCell.extraText;
                // keyIndex of the header cell (used by native click emission, mirrors iOS).
                if (hCell.keyIndex != null) hm.keyIndex = hCell.keyIndex;
                // Aggregate from merged span (covers both this cell and covered cells)
                const anchorKey = `${rowIdx}_${colIdx}`;
                if (mergedAnchorClassif.has(anchorKey)) {
                    const clInfo = mergedAnchorClassif.get(anchorKey);
                    hm.classificationLinePosition |= clInfo.pos;
                    if (!hm.classificationLineColor && clInfo.color) hm.classificationLineColor = normalizeColor(clInfo.color);
                }
                // keyIndex must be part of the keep-condition: merged header anchors
                // (e.g. indicator-group titles) carry ONLY keyIndex — no classification
                // line/icon/extraText — and were dropped to null, so native
                // rebuildMergedCells lost header merges after expand/collapse.
                hMetaArr.push(
                    hm.classificationLinePosition > 0 || hm.icon || hm.extraText || hm.keyIndex != null
                        ? hm
                        : null
                );
            }
        }
        columns[colIdx].__headerMeta = hMetaArr;
    }

    // Post-process column width constraints for progressStyle and icon cells.
    // progressStyle cells must show full text without wrapping (break through maxWidth).
    // Icon cells need extra width for icon + padding. VTable's auto-width only measures
    // text, so we set minWidth here to guarantee icon space and bump maxWidth if needed.
    for (let c = 0; c < colCount; c++) {
        let hasProgressStyle = false;
        const colWidthCap = columns[c].maxWidth || maxWidth;
        let maxNeededW = colWidthCap;
        let iconNeededW = 0;
        for (let r = headerRowCount; r < dataSource.length; r++) {
            const cell = dataSource[r]?.[c];
            if (!cell) continue;
            const cFontSize = cell.fontSize ?? itemConfig?.fontSize ?? 14;
            const cPadL = cell.textPaddingLeft ?? cell.textPaddingHorizontal ?? itemConfig?.textPaddingHorizontal ?? 12;
            const cPadR = cell.textPaddingRight ?? cell.textPaddingHorizontal ?? itemConfig?.textPaddingHorizontal ?? 12;
            const cTitle = cell.title ?? '';
            if (cell.progressStyle) {
                hasProgressStyle = true;
                // Width will be measured accurately in vtable_util.js via canvas.measureText().
            }
            // Cells with an icon OR explicit per-cell padding (e.g. tree-table
            // sequence column: textPaddingLeft grows with nesting depth) reserve
            // space beyond what VTable's text-only auto-width can measure.
            if (cell.icon || cell.textPaddingLeft != null || cell.textPaddingRight != null) {
                const iW = cell.icon ? (cell.icon.width ?? 16) : 0;
                const iPad = cell.icon ? (cell.icon.paddingHorizontal ?? 4) : 0;
                // Estimated text width (CJK ~1em per glyph) + icon space + padding.
                // The text contribution is clamped to the column's maxWidth:
                // overlong dimension values must wrap within the column width
                // (aligned with Android/iOS, where the native table clamps the
                // column at maxWidth and wraps), instead of inflating the
                // column to the single-line text width and staying on one line
                // (缺陷 71325727:【鸿蒙】【报表】维度较长,应该换行显示).
                // Icon + padding space is still reserved in full so icons stay
                // visible; short-text cells (textW < maxWidth) keep the exact
                // same width behaviour as before.
                const textW = Math.min(estimateTextWidth(cTitle, cFontSize), colWidthCap);
                const needed = textW + iW + iPad + cPadL + cPadR + 8; // +8px tolerance
                if (needed > maxNeededW) maxNeededW = needed;
                if (needed > iconNeededW) iconNeededW = needed;
            }
        }
        if (hasProgressStyle) {
            // Mark column so vtable_util.js can measure and set exact width via canvas.measureText().
            columns[c].__progressStyle = true;
            columns[c].style.autoWrapText = false;
            columns[c].headerStyle.autoWrapText = false;
        } else {
            // Also account for header lock icon when present
            if (columns[c].__lockInfo && columns[c].__lockInfo.showLock) {
                const hTitle = columns[c].title || '';
                const hFontSize = columns[c].headerStyle?.fontSize ?? itemConfig?.fontSize ?? 14;
                const hPadH = 12; // default header padding
                // iPad=4, iW=13. CJK glyphs are ~1em wide — the previous flat
                // 0.65 multiplier under-estimated Chinese titles by ~35%, so the
                // column was too narrow and the (right-pinned) lock icon sat on
                // top of the overflowing title text.
                const lockNeeded = estimateTextWidth(hTitle, hFontSize) + 4 + 13 + hPadH * 2 + 8;
                if (lockNeeded > maxNeededW) maxNeededW = lockNeeded;
                if (lockNeeded > iconNeededW) iconNeededW = lockNeeded;
            }
            // Also account for header cell icon (e.g. sort indicator) — same estimate
            // as body icon cells, applied to the header row.
            const hMeta0 = columns[c].__headerMeta?.[0];
            if (hMeta0 && hMeta0.icon) {
                const sIcon = hMeta0.icon;
                const sW = sIcon.width ?? 16;
                const sPad = sIcon.paddingHorizontal ?? 4;
                const sTitle = columns[c].title || '';
                const sFontSize = columns[c].headerStyle?.fontSize ?? itemConfig?.fontSize ?? 14;
                const sortNeeded = estimateTextWidth(sTitle, sFontSize) + sW + sPad + 12 * 2 + 8;
                if (sortNeeded > maxNeededW) maxNeededW = sortNeeded;
                if (sortNeeded > iconNeededW) iconNeededW = sortNeeded;
            }
            // Header extra-text badge (e.g. fiscal-calendar tag) — needs its own width
            // so the title + badge fit without truncation (iOS accounts for it natively).
            if (hMeta0 && hMeta0.extraText) {
                const etBg = hMeta0.extraText.backgroundStyle || {};
                const eW = etBg.width ?? 16;
                const ePad = 2; // gap between title text and badge
                const eTitle = columns[c].title || '';
                const eFontSize = columns[c].headerStyle?.fontSize ?? itemConfig?.fontSize ?? 14;
                const etNeeded = estimateTextWidth(eTitle, eFontSize) + eW + ePad + 12 * 2 + 8;
                if (etNeeded > maxNeededW) maxNeededW = etNeeded;
                if (etNeeded > iconNeededW) iconNeededW = etNeeded;
            }
            if (maxNeededW > (columns[c].maxWidth || maxWidth)) {
                columns[c].maxWidth = maxNeededW;
            }
            // Guarantee VTable auto-width doesn't shrink below icon/lock requirements.
            const newMinWidth = Math.max(columns[c].minWidth || minWidth, Math.ceil(iconNeededW));
            if (newMinWidth > (columns[c].minWidth || 0)) {
                columns[c].minWidth = newMinWidth;
            }
        }
    }

    // --- Build records (body rows, skip the header row only when there is one) ---
    const records = [];
    for (let rowIdx = headerRowCount; rowIdx < dataSource.length; rowIdx++) {
        const row = dataSource[rowIdx];
        const record = { __rowIndex: rowIdx };

        for (let colIdx = 0; colIdx < colCount; colIdx++) {
            const cell = row?.[colIdx] ?? {};
            // Clear text for cells covered by a vertical/horizontal merge (non-anchor)
            // to prevent content overlap when VTable renders the merged cell on top.
            const isCovered = mergedCoveredSet.has(`${rowIdx}_${colIdx}`);
            record[String(colIdx)] = isCovered ? '' : (cell.title ?? '');
            const cellMeta = isCovered ? { title: '', keyIndex: cell.keyIndex ?? 0 } : buildCellMeta(cell, itemConfig);
            // Aggregate classificationLine from entire merged span into the anchor cell.
            if (!isCovered) {
                const anchorKey = `${rowIdx}_${colIdx}`;
                if (mergedAnchorClassif.has(anchorKey)) {
                    const clInfo = mergedAnchorClassif.get(anchorKey);
                    const existingPos = cellMeta.classificationLinePosition || 0;
                    cellMeta.classificationLinePosition = existingPos | clInfo.pos;
                    if (!cellMeta.classificationLineColor && clInfo.color) {
                        cellMeta.classificationLineColor = normalizeColor(clInfo.color);
                    }
                }
            }
            record[`__meta_${colIdx}`] = cellMeta;
        }

        records.push(record);
    }

    // --- Compute per-cell style overrides ---
    const { customCellStyle, customCellStyleArrangement } = buildCellStyleArrangements(dataSource, itemConfig);

    // frozenRowCount for VTable is the TOTAL number of frozen rows from the top.
    // VTable clamps it to at least the header level count, so:
    //   frozenRows=0 -> showHeader=false -> frozenRowCount=0 (no rows frozen)
    //   frozenRows=1 -> showHeader=true  -> frozenRowCount=1 (header frozen)
    //   frozenRows=2 -> showHeader=true  -> frozenRowCount=2 (header + 1 body row frozen)
    const vtableFrozenRowCount = showHeader ? Math.max(1, frozenRows) : 0;

    return { records, columns, mergedCells, customCellStyle, customCellStyleArrangement, frozenRowCount: vtableFrozenRowCount, showHeader };
}

/**
 * Compute the effective initial frozenColCount from frozenAbility + frozenColumns.
 * Logic matches iOS: frozenColumns are permanently frozen, frozenAbility columns
 * with locked:true extend the frozen range consecutively.
 *
 * @param {object} frozenAbility - { [colIndex]: { locked: boolean } }
 * @param {number} frozenColumns - Number of permanently frozen columns
 * @param {number} colCount - Total number of columns
 * @returns {number} Effective initial frozen column count
 */
export function computeInitialFrozenColCount(frozenAbility, frozenColumns, colCount) {
    let frozenColCount = frozenColumns || 0;
    if (!frozenAbility || typeof frozenAbility !== 'object') return frozenColCount;

    // Scan from frozenColumns outward, find consecutive locked columns
    for (let i = frozenColCount; i < colCount; i++) {
        const entry = frozenAbility[String(i)];
        if (entry && entry.locked) {
            frozenColCount = i + 1;
        } else if (entry) {
            // Has frozenAbility entry but not locked → stop here
            break;
        }
    }

    return frozenColCount;
}

/**
 * Build VTable theme object from ReportTable props.
 */
export function buildVTableTheme(props) {
    const { lineColor, itemConfig = {}, showBorder = false } = props;

    const borderColor = normalizeColor(lineColor || '#e8e8e8');
    const bgColor = normalizeColor(itemConfig.backgroundColor || '#FFFFFF');
    const fontSize = itemConfig.fontSize || 14;
    const textColor = normalizeColor(itemConfig.textColor || '#222222');
    const textAlign = mapTextAlign(itemConfig.textAlignment ?? 0);
    const isBold = !!itemConfig.isOverstriking;
    const fontWeight = isBold ? 'bold' : 'normal';
    const minHeight = itemConfig?.__minHeight ?? 40;
    const vertPad = Math.max(0, Math.floor((minHeight - fontSize - 3) / 2));
    const padding = [vertPad, itemConfig.textPaddingHorizontal ?? 12];

    return {
        defaultStyle: {
            fontSize, color: textColor, bgColor, textAlign, fontWeight, padding,
            borderColor, borderLineWidth: 1,
        },
        headerStyle: {
            fontSize, color: textColor, bgColor, textAlign, fontWeight, padding,
            borderColor, borderLineWidth: 1,
        },
        bodyStyle: {
            fontSize, color: textColor, bgColor, textAlign, fontWeight, padding,
            borderColor, borderLineWidth: 1,
        },
        // VTable applies different theme styles to frozen columns/rows.
        // Keep them identical to the normal body/header styles so that locking
        // a column does not change its text color or background.
        rowHeaderStyle: {
            fontSize, color: textColor, bgColor, textAlign, fontWeight, padding,
            borderColor, borderLineWidth: 1,
        },
        rightFrozenStyle: {
            fontSize, color: textColor, bgColor, textAlign, fontWeight, padding,
            borderColor, borderLineWidth: 1,
        },
        bottomFrozenStyle: {
            fontSize, color: textColor, bgColor, textAlign, fontWeight, padding,
            borderColor, borderLineWidth: 1,
        },
        cornerHeaderStyle: {
            fontSize, color: textColor, bgColor, textAlign, fontWeight, padding,
            borderColor, borderLineWidth: 1,
        },
        frameStyle: {
            borderColor,
            borderLineWidth: showBorder ? 1 : 0,
        },
        frozenColumnLine: {
            // Shadow is controlled dynamically in ArkTS based on horizontal scroll offset.
            // It is applied via controller.updateOption when scrollLeft > 0.
        },
        scrollStyle: {
            visible: 'none',
            barWidth: 0,
            hoverOn: false,
        },
    };
}

/**
 * Convert updateData params to VTable changeCellValues format.
 * `metas` carries per-cell metadata (icon/richText/padding, from buildCellMeta)
 * alongside the text values — the native side writes them to
 * record['__meta_<col>'] so partial updates can change icons (e.g. the detail
 * table's first-column icon when switching edit/copy/delete operate mode).
 */
export function convertUpdateData(data, x, y, itemConfig = {}) {
    const values = [];
    const metas = [];
    for (let rowIdx = 0; rowIdx < data.length; rowIdx++) {
        const rowValues = [];
        const rowMetas = [];
        for (let colIdx = 0; colIdx < (data[rowIdx]?.length ?? 0); colIdx++) {
            const cell = data[rowIdx][colIdx];
            rowValues.push(cell?.title ?? '');
            rowMetas.push(buildCellMeta(cell ?? {}, itemConfig));
        }
        values.push(rowValues);
        metas.push(rowMetas);
    }
    // Cross-platform alignment: iOS native treats `y` as a full-data index
    // (data[0] is the header). VTable row indices match the original data
    // indices because the header row (when present) is row 0.
    return {
        startCol: x,
        startRow: y,
        values,
        metas,
    };
}

/**
 * Convert spliceData params to VTable addRecords/deleteRecords format.
 *
 * Cross-platform note:
 *   - iOS native receives `y` as a full-data index (data[0] is the header row).
 *   - Android native also receives `y` as a full-data index.
 *   - VTable's `records` array starts at dataSource[headerRowCount].
 *     headerRowCount is 1 when frozenRows>0 (dataSource[0] is header), 0 when frozenRows=0.
 */
export function convertSpliceData(params, colCount, itemConfig = {}, headerRowCount = 1) {
    const operations = [];
    for (const item of params) {
        const { data = [], l = 0, y = 0 } = item;
        // `y` is a full-data index. Convert to body index.
        const bodyY = Math.max(0, y - headerRowCount);

        const deleteIndices = [];
        for (let i = 0; i < l; i++) {
            deleteIndices.push(bodyY + i);
        }

        const newRecords = [];
        for (let rowIdx = 0; rowIdx < data.length; rowIdx++) {
            const row = data[rowIdx];
            const record = { __rowIndex: bodyY + rowIdx };
            for (let colIdx = 0; colIdx < colCount; colIdx++) {
                const cell = row?.[colIdx] ?? {};
                record[String(colIdx)] = cell.title ?? '';
                record[`__meta_${colIdx}`] = buildCellMeta(cell, itemConfig);
            }
            newRecords.push(record);
        }

        operations.push({ deleteIndices, addAtIndex: bodyY, newRecords });
    }
    return operations;
}
