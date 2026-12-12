// Per-document tool state & unapplied draft manager for dockable specialist tools.
// Ensures switching tabs preserves each document's active tool view, brush settings,
// and unapplied drafts without cross-document leakage.

function createSkeletonSession() {
  return {
    filterQuery: '',
    lastBoneId: null
  };
}

function createSkinSession() {
  return {
    layerId: null,
    boneId: null,
    anchorId: null,
    mode: 'add',
    radius: 22,
    power: 35,
    axis: 'down',
    start: 16,
    end: 88,
    cols: 6,
    rows: 8,
    zoom: 1,
    panX: 0,
    panY: 0,
    wire: true,
    pickedVertex: -1,
    drafts: new Map(), // Map<layerId, skin | null>
    undo: [],
    redo: []
  };
}

function createCutSession() {
  return {
    subMode: 'cut', // 'cut' | 'repair'
    layerId: null,
    tool: 'rect', // 'rect' | 'polygon' | 'lasso' | 'wand' | 'paint' | 'erase' | 'joint' | 'pan'
    maskOp: 'replace', // 'replace' | 'add' | 'sub'
    brushSize: 28,
    wandTol: 32,
    wandConnected: false,
    showOverlay: true,
    partName: '',
    createBone: true,
    parentBoneId: null,
    zoom: 1,
    ox: 0,
    oy: 0,
    fittedLayerKey: null,
    maskWidth: 0,
    maskHeight: 0,
    mask: null, // Uint8Array | null
    points: null, // { pivot: {x,y}, tip: {x,y} } | null
    history: [],
    future: [],
    // Edge repair draft state
    repairTool: 'paint', // 'paint' | 'erase' | 'pan'
    repairMode: 'after', // 'before' | 'after' | 'diff'
    repairSize: 32,
    repairReach: 14,
    repairAllAppearances: true,
    repairAppearance: null,
    repairStrokes: [],
    repairFuture: []
  };
}

function createParticlesSession() {
  return {
    filterKind: 'all', // 'all' | 'emitter' | 'trail'
    openSections: new Set(['basic', 'emission', 'schedule'])
  };
}

function createTransitionSession() {
  return {
    fromClipId: null,
    toClipId: null,
    fromAppearance: '',
    toAppearance: '',
    mode: 'crossfade', // 'direct' | 'crossfade' | 'inertial'
    duration: 0.24,
    attachmentMode: 'crossfade', // 'discrete' | 'crossfade'
    swapThreshold: 0.5,
    unauthoredPolicy: 'preserve', // 'preserve' | 'settle-rest'
    scrubProgress: 0.5,
    previewActive: false,
    overlayEnabled: false,
    overlayClipId: null,
    overlayMode: 'additive', // 'additive' | 'override'
    overlayWeight: 100,
    maskRootBoneId: ''
  };
}

const factories = {
  skeleton: createSkeletonSession,
  skin: createSkinSession,
  cut: createCutSession,
  particles: createParticlesSession,
  transition: createTransitionSession
};

function hasNonEmptyMask(mask) {
  if (!(mask instanceof Uint8Array)) return false;
  for (let i = 0; i < mask.length; i++) if (mask[i]) return true;
  return false;
}

export function createToolSessionStore() {
  const byDoc = new Map();

  function ensureDoc(documentId) {
    const key = String(documentId || 'default');
    let record = byDoc.get(key);
    if (!record) {
      record = {
        skeleton: createSkeletonSession(),
        skin: createSkinSession(),
        cut: createCutSession(),
        particles: createParticlesSession()
      };
      byDoc.set(key, record);
    }
    return record;
  }

  function getSession(documentId, toolId) {
    if (!Object.hasOwn(factories, toolId)) throw Error('未知工具会话类型：' + toolId);
    return ensureDoc(documentId)[toolId];
  }

  function describePendingDraft({documentId, panelId = null} = {}) {
    const key = String(documentId || 'default');
    const record = byDoc.get(key);
    if (!record) return {hasDraft: false, count: 0, panelIds: [], summary: ''};
    const panelIds = [];
    const parts = [];
    let count = 0;

    if ((!panelId || panelId === 'skin') && record.skin.drafts.size > 0) {
      panelIds.push('skin');
      count += record.skin.drafts.size;
      parts.push(`蒙皮（${record.skin.drafts.size} 个图层待应用权重）`);
    }
    if (!panelId || panelId === 'cut') {
      const hasCutMask = hasNonEmptyMask(record.cut.mask);
      const hasRepair = record.cut.repairStrokes.some(s => !s.clear);
      if (hasCutMask || hasRepair) {
        panelIds.push('cut');
        count += (hasCutMask ? 1 : 0) + (hasRepair ? 1 : 0);
        parts.push(hasCutMask && hasRepair ? '拆层与补绘（未应用的选区和补绘笔画）' : hasCutMask ? '拆层（未拆出的部件选区）' : '补绘（未应用的边缘补绘笔画）');
      }
    }

    return {
      hasDraft: panelIds.length > 0,
      count,
      panelIds,
      summary: parts.join('、')
    };
  }

  function hasPendingDraft(options = {}) {
    return describePendingDraft(options).hasDraft;
  }

  function discardDrafts({documentId, panelId = null} = {}) {
    const key = String(documentId || 'default');
    const record = byDoc.get(key);
    if (!record) return;
    if (!panelId || panelId === 'skin') {
      record.skin.drafts.clear();
      record.skin.undo.length = 0;
      record.skin.redo.length = 0;
      record.skin.pickedVertex = -1;
    }
    if (!panelId || panelId === 'cut') {
      if (record.cut.mask) record.cut.mask.fill(0);
      record.cut.points = null;
      record.cut.history.length = 0;
      record.cut.future.length = 0;
      record.cut.repairStrokes.length = 0;
      record.cut.repairFuture.length = 0;
    }
  }

  function deleteDocument(documentId) {
    byDoc.delete(String(documentId || 'default'));
  }

  return {
    getSession,
    hasPendingDraft,
    describePendingDraft,
    discardDrafts,
    deleteDocument
  };
}
