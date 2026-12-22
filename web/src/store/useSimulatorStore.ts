import { create } from 'zustand';
import { ApiError, api } from '@/api/client';
import type {
  ExecutionKind,
  ExecutionRecord,
  ExecutionSummary,
  Facets,
  LatestResponse,
  LogFilters,
  SourceStatus,
  WorkflowStep,
} from '@/types';

export type TabId = 'workflow' | 'agw' | 'ags' | 'aos' | 'cas' | 'combined';
export type Theme = 'dark' | 'light';

/** Chat turns, uploads and approvals by default; plain API calls and service noise on request. */
export const DEFAULT_KINDS: ExecutionKind[] = ['CHAT', 'ATTACHMENT', 'APPROVAL'];

const DEFAULT_FILTERS: LogFilters = {
  q: '',
  component: 'ALL',
  statuses: [],
  kinds: [...DEFAULT_KINDS],
  tool: '',
  from: '',
  to: '',
};

export const AUTO_REFRESH_OPTIONS = [
  { label: 'Off', value: 0 },
  { label: '5s', value: 5_000 },
  { label: '10s', value: 10_000 },
  { label: '30s', value: 30_000 },
  { label: '1m', value: 60_000 },
  { label: '2m', value: 120_000 },
  { label: '5m', value: 300_000 },
  { label: '10m', value: 600_000 },
];

const readTheme = (): Theme => {
  if (typeof window === 'undefined') return 'dark';
  const stored = window.localStorage.getItem('aiws:theme');
  return stored === 'light' ? 'light' : 'dark';
};

const applyTheme = (theme: Theme) => {
  document.documentElement.classList.toggle('dark', theme === 'dark');
  window.localStorage.setItem('aiws:theme', theme);
};

/** Details panel sizing. The panel is drag-resizable and its size is remembered. */
export const DETAILS_MIN_HEIGHT = 150;
export const DETAILS_DEFAULT_HEIGHT = 320;
/** How far the panel opens when a node is clicked — a peek, not a takeover. */
export const DETAILS_PEEK_HEIGHT = 250;

/** Never let the details panel squeeze the diagram below this. */
const DIAGRAM_MIN_HEIGHT = 150;
/** Header, execution summary, diagram toolbar and step navigator. */
const CHROME_HEIGHT = 190;

const detailsCeiling = (): number =>
  typeof window === 'undefined'
    ? 640
    : Math.max(DETAILS_MIN_HEIGHT, window.innerHeight - DIAGRAM_MIN_HEIGHT - CHROME_HEIGHT);

/**
 * First-run height. A laptop screen cannot spare the full default without
 * leaving the diagram a sliver, so the opening split is proportional and the
 * default is only ever the ceiling.
 */
const initialDetailsHeight = (): number =>
  clampDetailsHeight(
    typeof window === 'undefined'
      ? DETAILS_DEFAULT_HEIGHT
      : Math.min(DETAILS_DEFAULT_HEIGHT, Math.round(window.innerHeight * 0.34)),
  );

export const clampDetailsHeight = (px: number): number =>
  Math.round(Math.min(Math.max(px, DETAILS_MIN_HEIGHT), detailsCeiling()));

const readStored = <T,>(key: string, parse: (raw: string) => T, fallback: T): T => {
  if (typeof window === 'undefined') return fallback;
  const raw = window.localStorage.getItem(key);
  if (raw === null) return fallback;
  try {
    return parse(raw);
  } catch {
    return fallback;
  }
};

const store = (key: string, value: string) => {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    /* private mode — the preference simply does not persist */
  }
};

interface SimulatorState {
  records: ExecutionSummary[];
  source: SourceStatus | null;
  totalRecords: number;
  facets: Facets | null;
  /** When the next automatic refresh fires (epoch ms), for the countdown. */
  nextRefreshAt: number | null;
  /** Last refresh failure, shown without clearing the list. */
  refreshError: string | null;

  selectedId: string | null;
  execution: ExecutionRecord | null;
  currentStepIndex: number;
  /** Bumped on every successful selection; the diagram re-fits when it changes. */
  viewSeq: number;

  listLoading: boolean;
  listError: string | null;
  executionLoading: boolean;
  executionError: string | null;
  refreshing: boolean;

  filters: LogFilters;
  /** Records to request. `0` asks for all of them. */
  limit: number;
  /** How many executions the backend found before the limit was applied. */
  matchedRecords: number;
  autoRefreshMs: number;
  errorPanelOpen: boolean;
  activeTab: TabId;
  theme: Theme;

  /** Layout — all three are remembered between sessions. */
  detailsHeight: number;
  detailsCollapsed: boolean;
  sidebarCollapsed: boolean;
  /** True while the divider is being dragged — size animations pause. */
  detailsDragging: boolean;
  /** Diagram takes over the whole viewport. */
  diagramFullscreen: boolean;
  /** Bumped whenever the canvas changes size, so the diagram can re-fit. */
  stageSeq: number;

  loadLatest: (options?: { silent?: boolean }) => Promise<void>;
  refresh: (options?: { auto?: boolean }) => Promise<void>;
  setNextRefreshAt: (at: number | null) => void;
  selectExecution: (id: string) => Promise<void>;
  setFilters: (patch: Partial<LogFilters>) => void;
  resetFilters: () => void;
  setLimit: (limit: number) => void;
  setAutoRefreshMs: (ms: number) => void;
  setActiveTab: (tab: TabId) => void;
  toggleErrorPanel: (open?: boolean) => void;
  toggleTheme: () => void;

  setDetailsHeight: (px: number) => void;
  resetDetailsHeight: () => void;
  toggleDetailsCollapsed: (collapsed?: boolean) => void;
  /** Opens a collapsed panel a little; an open panel keeps its size. */
  peekDetails: () => void;
  toggleSidebar: (collapsed?: boolean) => void;
  setDetailsDragging: (dragging: boolean) => void;
  setDiagramFullscreen: (full: boolean) => void;
  toggleDiagramFullscreen: () => void;

  goToStep: (index: number) => void;
  nextStep: () => void;
  previousStep: () => void;
  resetSteps: () => void;
  selectStepById: (stepId: string) => void;
  focusError: (stepId?: string) => void;
  currentStep: () => WorkflowStep | null;
}

const listState = (data: LatestResponse) => ({
  records: data.records,
  source: data.source,
  totalRecords: data.total,
  matchedRecords: data.matched ?? data.records.length,
  facets: data.facets ?? null,
});

const message = (err: unknown): string =>
  err instanceof ApiError ? err.message : err instanceof Error ? err.message : 'Unexpected error.';

export const useSimulatorStore = create<SimulatorState>((set, get) => ({
  records: [],
  source: null,
  totalRecords: 0,
  matchedRecords: 0,
  facets: null,
  nextRefreshAt: null,
  refreshError: null,

  selectedId: null,
  execution: null,
  currentStepIndex: 0,
  viewSeq: 0,

  listLoading: false,
  listError: null,
  executionLoading: false,
  executionError: null,
  refreshing: false,

  filters: { ...DEFAULT_FILTERS },
  // 0 = every record the backend found; the sidebar can narrow it.
  limit: 0,
  autoRefreshMs: readStored(
    'aiws:autoRefreshMs',
    (raw) => {
      const value = Number(raw);
      if (!AUTO_REFRESH_OPTIONS.some((o) => o.value === value)) throw new Error('unknown interval');
      return value;
    },
    30_000,
  ),
  errorPanelOpen: false,
  activeTab: 'workflow',
  theme: readTheme(),

  detailsHeight: readStored(
    'aiws:detailsHeight',
    (raw) => {
      const parsed = Number(raw);
      if (!Number.isFinite(parsed)) throw new Error('not a height');
      return clampDetailsHeight(parsed);
    },
    initialDetailsHeight(),
  ),
  // Collapsed by default so the diagram gets the room; a node click opens it.
  detailsCollapsed: readStored('aiws:detailsCollapsed.v2', (raw) => raw === '1', true),
  sidebarCollapsed: readStored('aiws:sidebarCollapsed', (raw) => raw === '1', false),
  detailsDragging: false,
  diagramFullscreen: false,
  stageSeq: 0,

  loadLatest: async ({ silent } = {}) => {
    if (!silent) set({ listLoading: true });
    set({ listError: null });
    try {
      const { filters, limit } = get();
      const data = await api.latest(filters, limit);
      set({ ...listState(data), listLoading: false });
    } catch (err) {
      set({ listError: message(err), listLoading: false });
    }
  },

  refresh: async ({ auto } = {}) => {
    // An automatic tick never stacks on top of a refresh still running.
    if (get().refreshing) return;
    set({ refreshing: true, refreshError: null });
    try {
      const { filters, limit } = get();
      const data = await api.refresh(filters, limit);
      set({ ...listState(data), listError: null });

      // Keep the open record in sync with the newly read logs, without
      // losing the step the user is reading or re-fitting the diagram.
      const { selectedId } = get();
      if (selectedId) {
        try {
          const execution = await api.execution(selectedId);
          if (get().selectedId !== selectedId) return;
          set((state) => ({
            execution,
            executionError: null,
            currentStepIndex: Math.min(state.currentStepIndex, Math.max(execution.steps.length - 1, 0)),
          }));
        } catch (err) {
          // The record left the list (e.g. a history window moved) — keep showing it.
          if (!(err instanceof ApiError && err.status === 404)) throw err;
        }
      }
    } catch (err) {
      set({ refreshError: `${auto ? 'Auto refresh' : 'Refresh'} failed: ${message(err)}` });
    } finally {
      set({ refreshing: false });
    }
  },

  setNextRefreshAt: (nextRefreshAt) => set({ nextRefreshAt }),

  selectExecution: async (id) => {
    set({ selectedId: id, executionLoading: true, executionError: null });
    // The open record lives in the URL so it can be shared or reopened.
    try {
      window.history.replaceState(null, '', `#${encodeURIComponent(id)}`);
    } catch {
      /* sandboxed frame — not important */
    }
    try {
      const execution = await api.execution(id);
      set((state) => ({
        execution,
        executionLoading: false,
        currentStepIndex: 0,
        activeTab: 'workflow',
        viewSeq: state.viewSeq + 1,
      }));
    } catch (err) {
      set({
        execution: null,
        executionError: message(err),
        executionLoading: false,
      });
    }
  },

  setFilters: (patch) => set((state) => ({ filters: { ...state.filters, ...patch } })),
  resetFilters: () => set({ filters: { ...DEFAULT_FILTERS } }),
  setLimit: (limit) => set({ limit }),
  setAutoRefreshMs: (autoRefreshMs) => {
    store('aiws:autoRefreshMs', String(autoRefreshMs));
    set({ autoRefreshMs, nextRefreshAt: null });
  },
  setActiveTab: (activeTab) => set({ activeTab }),
  toggleErrorPanel: (open) =>
    set((state) => ({ errorPanelOpen: open ?? !state.errorPanelOpen })),

  toggleTheme: () => {
    const theme: Theme = get().theme === 'dark' ? 'light' : 'dark';
    applyTheme(theme);
    set({ theme });
  },

  setDetailsHeight: (px) => {
    const detailsHeight = clampDetailsHeight(px);
    if (detailsHeight === get().detailsHeight) return;
    store('aiws:detailsHeight', String(detailsHeight));
    set((state) => ({ detailsHeight, stageSeq: state.stageSeq + 1 }));
  },

  resetDetailsHeight: () => {
    const detailsHeight = initialDetailsHeight();
    store('aiws:detailsHeight', String(detailsHeight));
    set((state) => ({
      detailsHeight,
      detailsCollapsed: false,
      stageSeq: state.stageSeq + 1,
    }));
  },

  toggleDetailsCollapsed: (collapsed) => {
    const detailsCollapsed = collapsed ?? !get().detailsCollapsed;
    store('aiws:detailsCollapsed.v2', detailsCollapsed ? '1' : '0');
    set((state) => ({ detailsCollapsed, stageSeq: state.stageSeq + 1 }));
  },

  peekDetails: () => {
    const { detailsCollapsed } = get();
    if (!detailsCollapsed) return;
    const detailsHeight = clampDetailsHeight(DETAILS_PEEK_HEIGHT);
    store('aiws:detailsCollapsed.v2', '0');
    store('aiws:detailsHeight', String(detailsHeight));
    set((state) => ({ detailsCollapsed: false, detailsHeight, stageSeq: state.stageSeq + 1 }));
  },

  setDetailsDragging: (detailsDragging) => set({ detailsDragging }),

  toggleSidebar: (collapsed) => {
    const sidebarCollapsed = collapsed ?? !get().sidebarCollapsed;
    store('aiws:sidebarCollapsed', sidebarCollapsed ? '1' : '0');
    set((state) => ({ sidebarCollapsed, stageSeq: state.stageSeq + 1 }));
  },

  setDiagramFullscreen: (full) =>
    set((state) =>
      state.diagramFullscreen === full
        ? state
        : { diagramFullscreen: full, stageSeq: state.stageSeq + 1 },
    ),

  toggleDiagramFullscreen: () => get().setDiagramFullscreen(!get().diagramFullscreen),

  goToStep: (index) => {
    const steps = get().execution?.steps ?? [];
    if (!steps.length) return;
    set({ currentStepIndex: Math.min(Math.max(index, 0), steps.length - 1) });
  },

  nextStep: () => get().goToStep(get().currentStepIndex + 1),
  previousStep: () => get().goToStep(get().currentStepIndex - 1),
  resetSteps: () => set({ currentStepIndex: 0 }),

  selectStepById: (stepId) => {
    const steps = get().execution?.steps ?? [];
    const index = steps.findIndex((step) => step.id === stepId);
    if (index >= 0) set({ currentStepIndex: index });
  },

  focusError: (stepId) => {
    if (!stepId) return;
    get().selectStepById(stepId);
    get().peekDetails();
    set({ errorPanelOpen: false, activeTab: 'workflow' });
  },

  currentStep: () => {
    const { execution, currentStepIndex } = get();
    return execution?.steps[currentStepIndex] ?? null;
  },
}));

// Apply the persisted theme before the first paint of the app shell.
applyTheme(useSimulatorStore.getState().theme);
