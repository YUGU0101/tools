const api = window.vaultAPI;

const SEARCH_ENGINES = {
  bing: (q) => `https://www.bing.com/search?q=${encodeURIComponent(q)}`,
  baidu: (q) => `https://www.baidu.com/s?wd=${encodeURIComponent(q)}`,
  google: (q) => `https://www.google.com/search?q=${encodeURIComponent(q)}`,
  duckduckgo: (q) => `https://duckduckgo.com/?q=${encodeURIComponent(q)}`
};

const urlParams = new URLSearchParams(window.location.search);
const IS_INCOGNITO = urlParams.get('incognito') === '1';
const WINDOW_PARTITION = urlParams.get('partition') || 'persist:vault-browser';

const state = {
  webviewPreload: '',
  isIncognito: IS_INCOGNITO,
  partition: WINDOW_PARTITION,
  tabs: [],
  activeTabId: null,
  homeBookmarksOpen: false,
  opsBatchMode: false,
  opsSelectedIds: new Set(),
  draggingOpsItemId: null,
  draggingSnippetId: null,
  opsViewMode: (() => {
    try {
      return localStorage.getItem('orbit-ops-view-mode') === 'list' ? 'list' : 'card';
    } catch {
      return 'card';
    }
  })(),
  opsPage: 1,
  opsPageSize: (() => {
    try {
      const v = Number(localStorage.getItem('orbit-ops-page-size'));
      return [0, 9, 12, 15, 20].includes(v) ? v : 9;
    } catch {
      return 9;
    }
  })(),
  accounts: [],
  allAccounts: [],
  matchedAccounts: [],
  bookmarks: [],
  bookmarkFolders: [],
  settings: {
    searchEngine: 'bing',
    autoSavePrompt: true,
    vaultLockTimeoutMin: 15,
    restoreSession: false,
    adBlockEnabled: true,
    mouseGesturesEnabled: true
  },
  adBlockConfig: { enabled: true, whitelist: [] },
  adBlockCounts: new Map(), // wcId -> count
  peekWebview: null,
  peekUrl: '',
  readerOpen: false,
  readerFontSize: 18,
  readerTheme: 'dark',
  readerMarkdown: '',
  workspaces: [{ id: 'ws-default', name: '默认', icon: '🌊' }],
  activeWorkspaceId: 'ws-default',
  zenMode: false,
  webPanels: [],
  activeWebPanelId: '',
  webPanelViews: new Map(), // panelId -> webview
  zappedSelectors: {}, // host -> string[]
  zapperActive: false,
  opsBoard: { groups: [], items: [], todos: [], snippets: [] },
  opsActiveGroup: '__chill__',
  opsSearchQuery: '',
  opsSnippetCat: '全部',
  opsSnippetQuery: '',
  vaultUnlockedUntil: 0,
  vaultHasPassword: false,
  vaultLockMode: 'unlock', // 'setup' | 'unlock' | 'change'
  pendingAfterUnlock: null,
  certWarningHosts: new Set(),
  activeCategory: '全部',
  searchQuery: '',
  sitePopoverQuery: '',
  bookmarkSearchQuery: '',
  collapsedFolders: new Set(),
  pendingCapture: null,
  pendingAutoFillByTab: new Map(), // tabId -> { accountId, autoSubmit }
  downloads: [],
  closedTabs: [],
  history: [],
  sitePrefs: {},
  splitOpen: false,
  splitWebview: null,
  splitDisposeTimer: null,
  sessionSaveTimer: null,
  loadProgressTimer: null,
  draggingTabId: null,
  draggingBookmarkId: null,
  addressSuggestions: [],
  addressSugIndex: -1,
  spotlightItems: [],
  spotlightIndex: 0,
  notesSaveTimer: null,
  latestScreenshotDataUrl: '',
  imageViewer: {
    open: false,
    src: '',
    scale: 1,
    rotate: 0,
    flipX: 1,
    tx: 0,
    ty: 0,
    dragging: false,
    startX: 0,
    startY: 0
  }
};

// DOM 元素
const $ = (id) => document.getElementById(id);
const els = {
  zenHoverTrigger: $('zen-hover-trigger'),
  btnBrandHome: $('btn-brand-home'),
  btnWorkspaceSwitch: $('btn-workspace-switch'),
  btnWsGoHome: $('btn-ws-go-home'),
  wsCurrentIcon: $('ws-current-icon'),
  wsCurrentName: $('ws-current-name'),
  workspacePopover: $('workspace-popover'),
  workspaceList: $('workspace-list'),
  wsAddForm: $('ws-add-form'),
  wsNewIcon: $('ws-new-icon'),
  wsNewName: $('ws-new-name'),
  tabsContainer: $('tabs-container'),
  incognitoBadge: $('incognito-badge'),
  btnNewTab: $('btn-new-tab'),
  titlebarClock: $('titlebar-clock'),
  tbClockTime: $('tb-clock-time'),
  tbClockFest: $('tb-clock-fest'),
  ntClockTime: $('nt-clock-time'),
  ntClockDate: $('nt-clock-date'),
  ntSolarTerm: $('nt-solar-term'),
  ntFestivalCountdown: $('nt-festival-countdown'),
  winMin: $('win-min'),
  winMax: $('win-max'),
  winClose: $('win-close'),
  btnToggleBookmarks: $('btn-toggle-bookmarks'),
  btnBack: $('btn-back'),
  btnForward: $('btn-forward'),
  btnReload: $('btn-reload'),
  btnAutoRefresh: $('btn-auto-refresh'),
  autoRefreshBadge: $('auto-refresh-badge'),
  autoRefreshPopover: $('auto-refresh-popover'),
  arStatusText: $('ar-status-text'),
  btnArOff: $('btn-ar-off'),
  arCustomMin: $('ar-custom-min'),
  btnArApply: $('btn-ar-apply'),
  btnHome: $('btn-home'),
  securityIcon: $('security-icon'),
  certPopover: $('cert-popover'),
  certStatusTitle: $('cert-status-title'),
  certHost: $('cert-host'),
  certProtoBadge: $('cert-proto-badge'),
  certBody: $('cert-body'),
  addressSuggestions: $('address-suggestions'),
  addressInput: $('address-input'),
  btnZoomOut: $('btn-zoom-out'),
  btnZoomPill: $('btn-zoom-pill'),
  btnZoomIn: $('btn-zoom-in'),
  btnReaderMode: $('btn-reader-mode'),
  btnAdblock: $('btn-adblock'),
  adblockCount: $('adblock-count'),
  adblockPopover: $('adblock-popover'),
  adblockHostLabel: $('adblock-host-label'),
  adblockStatusPill: $('adblock-status-pill'),
  adblockPageNum: $('adblock-page-num'),
  chkAdblockGlobal: $('chk-adblock-global'),
  btnAdblockWhitelist: $('btn-adblock-whitelist'),
  btnToggleZapper: $('btn-toggle-zapper'),
  btnClearZapper: $('btn-clear-zapper'),
  btnCopyLink: $('btn-copy-link'),
  btnQr: $('btn-qr'),
  pageLoadProgress: $('page-load-progress'),
  qrPopover: $('qr-popover'),
  qrDomain: $('qr-domain'),
  qrImg: $('qr-img'),
  btnQrCopyUrl: $('btn-qr-copy-url'),
  btnBookmark: $('btn-bookmark'),
  btnSiteVault: $('btn-site-vault'),
  siteVaultLabel: $('site-vault-label'),
  siteVaultPopover: $('site-vault-popover'),
  popoverDomain: $('popover-domain'),
  popoverList: $('popover-list'),
  btnPopoverGen: $('btn-popover-gen'),
  btnPopoverAdd: $('btn-popover-add'),
  btnSpotlight: $('btn-spotlight'),
  btnSplitView: $('btn-split-view'),
  btnWebpanel: $('btn-webpanel'),
  webpanelDrawer: $('webpanel-drawer'),
  webpanelTabs: $('webpanel-tabs'),
  btnWpAdd: $('btn-wp-add'),
  btnWpReload: $('btn-wp-reload'),
  btnWpOpenTab: $('btn-wp-open-tab'),
  btnWpClose: $('btn-wp-close'),
  webpanelHost: $('webpanel-host'),
  webpanelModal: $('webpanel-modal'),
  btnCloseWpModal: $('btn-close-wp-modal'),
  webpanelForm: $('webpanel-form'),
  wpTitle: $('wp-title'),
  wpIcon: $('wp-icon'),
  wpUrl: $('wp-url'),
  btnCancelWpModal: $('btn-cancel-wp-modal'),
  btnNotes: $('btn-notes'),
  btnHistory: $('btn-history'),
  historyPopover: $('history-popover'),
  historySearchInput: $('history-search-input'),
  historyList: $('history-list'),
  btnClearHistory: $('btn-clear-history'),
  btnPageDark: $('btn-page-dark'),
  btnIncognito: $('btn-incognito'),
  btnPrint: $('btn-print'),
  btnScreenshot: $('btn-screenshot'),
  screenshotPopover: $('screenshot-popover'),
  btnSsRegion: $('btn-ss-region'),
  btnSsHideCapture: $('btn-ss-hide-capture'),
  btnSsVisible: $('btn-ss-visible'),
  btnSsFullpage: $('btn-ss-fullpage'),
  btnSsOpenDir: $('btn-ss-open-dir'),
  btnSsSettings: $('btn-ss-settings'),
  ssMenuKbdRegion: $('ss-menu-kbd-region'),
  ssMenuKbdLong: $('ss-menu-kbd-long'),
  btnDownloads: $('btn-downloads'),
  downloadsDot: $('downloads-dot'),
  downloadsPopover: $('downloads-popover'),
  downloadsList: $('downloads-list'),
  btnClearDownloads: $('btn-clear-downloads'),
  btnToggleVault: $('btn-toggle-vault'),
  vaultTotalBadge: $('vault-total-badge'),
  btnThemeToggle: $('btn-theme-toggle'),
  themeIconSvg: $('theme-icon-svg'),
  btnSettings: $('btn-settings'),
  bookmarksSidebar: $('bookmarks-sidebar'),
  btnAddBookmark: $('btn-add-bookmark'),
  btnAddFolder: $('btn-add-folder'),
  bookmarksTree: $('bookmarks-tree'),
  bmHoverCard: $('bm-hover-card'),
  bmHcTitle: $('bm-hc-title'),
  bmHcFolder: $('bm-hc-folder'),
  bmHcUrl: $('bm-hc-url'),
  btnHcOpen: $('btn-hc-open'),
  btnHcContainer: $('btn-hc-container'),
  btnHcNewtab: $('btn-hc-newtab'),
  btnHcEdit: $('btn-hc-edit'),
  btnHcDel: $('btn-hc-del'),
  bmFolderCard: $('bm-folder-card'),
  bmFcName: $('bm-fc-name'),
  bmFcCount: $('bm-fc-count'),
  btnFcOpenAll: $('btn-fc-open-all'),
  btnFcRename: $('btn-fc-rename'),
  btnFcDel: $('btn-fc-del'),
  btnFcAdd: $('btn-fc-add'),
  bmFcList: $('bm-fc-list'),
  bmFolderSuggestions: $('bm-folder-suggestions'),
  saveBanner: $('save-banner'),
  saveBannerTitle: $('save-banner-title'),
  saveBannerSub: $('save-banner-sub'),
  saveBannerNote: $('save-banner-note'),
  saveBannerScope: $('save-banner-scope'),
  saveBannerUser: $('save-banner-user'),
  saveBannerPw: $('save-banner-pw'),
  btnBannerPwEye: $('btn-banner-pw-eye'),
  btnBannerSave: $('btn-banner-save'),
  btnBannerSaveNew: $('btn-banner-save-new'),
  btnBannerCancel: $('btn-banner-cancel'),
  btnBannerDismiss: $('btn-banner-dismiss'),
  newtabView: $('newtab-view'),
  blankTabView: $('blank-tab-view'),
  blankTabForm: $('blank-tab-form'),
  blankTabInput: $('blank-tab-input'),
  btnBlankBackHome: $('btn-blank-back-home'),
  orbitLoadingOverlay: $('orbit-loading-overlay'),
  orbitLoadingHost: $('orbit-loading-host'),
  orbitErrorOverlay: $('orbit-error-overlay'),
  orbitErrTitle: $('orbit-err-title'),
  orbitErrDesc: $('orbit-err-desc'),
  orbitErrCode: $('orbit-err-code'),
  orbitErrUrl: $('orbit-err-url'),
  btnErrRetry: $('btn-err-retry'),
  btnErrBack: $('btn-err-back'),
  btnErrCopyUrl: $('btn-err-copy-url'),
  btnErrHome: $('btn-err-home'),
  opsGreeting: $('ops-greeting'),
  opsKpiDocs: $('ops-kpi-docs'),
  opsKpiTodos: $('ops-kpi-todos'),
  opsKpiSnippets: $('ops-kpi-snippets'),
  opsKpiAccounts: $('ops-kpi-accounts'),
  opsKpiVaultBtn: $('ops-kpi-vault-btn'),
  btnOpsIdConvert: $('btn-ops-id-convert'),
  btnOpsCopyUuid: $('btn-ops-copy-uuid'),
  btnOpsCopyPw: $('btn-ops-copy-pw'),
  btnOpsFocusCidr: $('btn-ops-focus-cidr'),
  btnOpsCidrCalc: $('btn-ops-cidr-calc'),
  opsLiveTs: $('ops-live-ts'),
  opsCidrInput: $('ops-cidr-input'),
  opsCidrResult: $('ops-cidr-result'),
  btnOpsMemoCopy: $('btn-ops-memo-copy'),
  opsMemoTextarea: $('ops-memo-textarea'),
  opsMemoChars: $('ops-memo-chars'),
  railVaultBadge: $('rail-vault-badge'),
  btnRailTheme: $('btn-rail-theme'),
  btnRailSettings: $('btn-rail-settings'),
  btnHomeTheme: $('btn-home-theme'),
  btnHomeSettings: $('btn-home-settings'),
  themePalettePopover: $('theme-palette-popover'),
  orbitCmdDropdown: $('orbit-cmd-dropdown'),
  opsKpiDocsBtn: $('ops-kpi-docs-btn'),
  opsKpiTodosBtn: $('ops-kpi-todos-btn'),
  opsKpiSnippetsBtn: $('ops-kpi-snippets-btn'),
  opsKpiDocsSub: $('ops-kpi-docs-sub'),
  opsKpiTodosSub: $('ops-kpi-todos-sub'),
  opsKpiSnippetsSub: $('ops-kpi-snippets-sub'),
  opsKpiAccountsSub: $('ops-kpi-accounts-sub'),
  opsTodoPct: $('ops-todo-pct'),
  opsTodoProgressBar: $('ops-todo-progress-bar'),
  orbitDocsPanel: $('orbit-docs-panel'),
  orbitScriptsPanel: $('orbit-scripts-panel'),
  orbitTodosPanel: $('orbit-todos-panel'),
  newtabSearchForm: $('newtab-search-form'),
  newtabSearchInput: $('newtab-search-input'),
  opsGroupTabs: $('ops-group-tabs'),
  btnOpsAddGroup: $('btn-ops-add-group'),
  btnOpsBulk: $('btn-ops-bulk'),
  btnOpsAddItem: $('btn-ops-add-item'),
  opsCardsContainer: $('ops-cards-container'),
  opsTodoCount: $('ops-todo-count'),
  btnOpsClearDone: $('btn-ops-clear-done'),
  opsTodoForm: $('ops-todo-form'),
  opsTodoInput: $('ops-todo-input'),
  opsTodoList: $('ops-todo-list'),
  opsSnippetCount: $('ops-snippet-count'),
  btnOpsAddSnippet: $('btn-ops-add-snippet'),
  opsSnippetSearch: $('ops-snippet-search'),
  opsSnippetCats: $('ops-snippet-cats'),
  opsSnippetList: $('ops-snippet-list'),
  opsGroupDatalist: $('ops-group-datalist'),
  opsItemModal: $('ops-item-modal'),
  opsItemModalTitle: $('ops-item-modal-title'),
  btnCloseOpsItem: $('btn-close-ops-item'),
  opsItemForm: $('ops-item-form'),
  opsItemId: $('ops-item-id'),
  opsItemTitle: $('ops-item-title'),
  opsItemUrl: $('ops-item-url'),
  opsItemGroup: $('ops-item-group'),
  opsItemNote: $('ops-item-note'),
  btnCancelOpsItem: $('btn-cancel-ops-item'),
  opsBulkModal: $('ops-bulk-modal'),
  btnCloseOpsBulk: $('btn-close-ops-bulk'),
  opsBulkForm: $('ops-bulk-form'),
  opsBulkGroup: $('ops-bulk-group'),
  opsBulkText: $('ops-bulk-text'),
  btnCancelOpsBulk: $('btn-cancel-ops-bulk'),
  opsSnippetModal: $('ops-snippet-modal'),
  opsSnippetModalTitle: $('ops-snippet-modal-title'),
  btnCloseOpsSnippet: $('btn-close-ops-snippet'),
  opsSnippetForm: $('ops-snippet-form'),
  opsSnippetId: $('ops-snippet-id'),
  opsSnippetTitle: $('ops-snippet-title'),
  opsSnippetCat: $('ops-snippet-cat'),
  opsSnippetContent: $('ops-snippet-content'),
  opsSnippetNote: $('ops-snippet-note'),
  btnCancelOpsSnippet: $('btn-cancel-ops-snippet'),
  webviewsContainer: $('webviews-container'),
  vaultDrawer: $('vault-drawer'),
  vaultUnlockStatus: $('vault-unlock-status'),
  btnLockVault: $('btn-lock-vault'),
  btnVaultHealth: $('btn-vault-health'),
  btnOpenStrongGen: $('btn-open-strong-gen'),
  btnAddAccount: $('btn-add-account'),
  vaultSearchInput: $('vault-search-input'),
  vaultCategoryBar: $('vault-category-bar'),
  vaultList: $('vault-list'),
  encryptionStatus: $('encryption-status'),
  btnDrawerImport2fa: $('btn-drawer-import-2fa'),
  btnDrawerImport: $('btn-drawer-import'),
  // Modals
  accountModal: $('account-modal'),
  accountModalTitle: $('account-modal-title'),
  btnCloseAccountModal: $('btn-close-account-modal'),
  accountForm: $('account-form'),
  accId: $('acc-id'),
  accTitle: $('acc-title'),
  accUrl: $('acc-url'),
  accUsername: $('acc-username'),
  accCategory: $('acc-category'),
  accPassword: $('acc-password'),
  accTotp: $('acc-totp'),
  btnAccScanTotp: $('btn-acc-scan-totp'),
  accNotes: $('acc-notes'),
  btnTogglePwVis: $('btn-toggle-pw-vis'),
  btnGenPw: $('btn-gen-pw'),
  btnCancelAccount: $('btn-cancel-account'),
  bookmarkModal: $('bookmark-modal'),
  bookmarkModalTitle: $('bookmark-modal-title'),
  btnCloseBookmarkModal: $('btn-close-bookmark-modal'),
  bookmarkForm: $('bookmark-form'),
  bmId: $('bm-id'),
  bmTitle: $('bm-title'),
  bmUrl: $('bm-url'),
  bmFolder: $('bm-folder'),
  bmOpenContainer: $('bm-open-container'),
  btnCancelBookmark: $('btn-cancel-bookmark'),
  folderModal: $('folder-modal'),
  folderModalTitle: $('folder-modal-title'),
  btnCloseFolderModal: $('btn-close-folder-modal'),
  folderForm: $('folder-form'),
  folderNameInput: $('folder-name-input'),
  btnCancelFolder: $('btn-cancel-folder'),
  settingsModal: $('settings-modal'),
  btnCloseSettings: $('btn-close-settings'),
  settingSearchEngine: $('setting-search-engine'),
  settingTheme: $('setting-theme'),
  settingDefaultZoom: $('setting-default-zoom'),
  settingNewtabMode: $('setting-newtab-mode'),
  settingNewtabCustomWrap: $('setting-newtab-custom-wrap'),
  settingNewtabCustomUrl: $('setting-newtab-custom-url'),
  settingAutoSave: $('setting-auto-save'),
  settingRestoreSession: $('setting-restore-session'),
  settingBookmarksDock: $('setting-bookmarks-dock'),
  settingOffworkEnabled: $('setting-offwork-enabled'),
  settingOffworkHour: $('setting-offwork-hour'),
  settingOffworkMin: $('setting-offwork-min'),
  settingOffworkWeekends: $('setting-offwork-weekends'),
  settingWorkspaceNickname: $('setting-workspace-nickname'),
  settingOpsViewMode: $('setting-ops-view-mode'),
  settingOpsPageSize: $('setting-ops-page-size'),
  settingPunchReminder: $('setting-punch-reminder'),
  settingPunchLead: $('setting-punch-lead'),
  settingPunchUrl: $('setting-punch-url'),
  settingMouseGestures: $('setting-mouse-gestures'),
  settingScreenshotShortcut: $('setting-screenshot-shortcut'),
  btnSsShortcutReset: $('btn-ss-shortcut-reset'),
  btnSsShortcutClear: $('btn-ss-shortcut-clear'),
  ssShortcutStatus: $('ss-shortcut-status'),
  settingScreenshotLongShortcut: $('setting-screenshot-long-shortcut'),
  btnSsLongReset: $('btn-ss-long-reset'),
  btnSsLongClear: $('btn-ss-long-clear'),
  ssLongShortcutStatus: $('ss-long-shortcut-status'),
  settingScreenshotAction: $('setting-screenshot-action'),
  settingAdblockEnabled: $('setting-adblock-enabled'),
  settingHibernateMin: $('setting-hibernate-min'),
  settingLazyRestoreTabs: $('setting-lazy-restore-tabs'),
  popoverSearchBar: $('popover-search-bar'),
  popoverSearchInput: $('popover-search-input'),
  popoverSearchCount: $('popover-search-count'),
  btnPopoverSearchClear: $('btn-popover-search-clear'),
  settingLockTimeout: $('setting-lock-timeout'),
  settingClipboardClear: $('setting-clipboard-clear'),
  btnChangeVaultPw: $('btn-change-vault-pw'),
  infoEncMode: $('info-enc-mode'),
  infoFilePath: $('info-file-path'),
  infoCacheSize: $('info-cache-size'),
  chkClearCache: $('chk-clear-cache'),
  chkClearHistory: $('chk-clear-history'),
  chkClearCookies: $('chk-clear-cookies'),
  btnClearPrivacy: $('btn-clear-privacy'),
  trustedCertsList: $('trusted-certs-list'),
  btnImportFile: $('btn-import-file'),
  btnOpenGaImport: $('btn-open-ga-import'),
  btnExportEncrypted: $('btn-export-encrypted'),
  btnExportJson: $('btn-export-json'),
  // Google Authenticator 2FA 导入模态框
  gaImportModal: $('ga-import-modal'),
  btnCloseGaModal: $('btn-close-ga-modal'),
  btnGaUpload: $('btn-ga-upload'),
  btnGaClipboard: $('btn-ga-clipboard'),
  gaUriInput: $('ga-uri-input'),
  btnGaParseUri: $('btn-ga-parse-uri'),
  gaError: $('ga-error'),
  gaPreviewWrap: $('ga-preview-wrap'),
  gaPreviewTitle: $('ga-preview-title'),
  gaPreviewList: $('ga-preview-list'),
  btnGaCancel: $('btn-ga-cancel'),
  btnGaConfirm: $('btn-ga-confirm'),
  // Peek 悬浮预览与阅读模式
  peekModal: $('peek-modal'),
  peekBack: $('peek-back'),
  peekReload: $('peek-reload'),
  peekTitle: $('peek-title'),
  peekUrl: $('peek-url'),
  btnPeekExpand: $('btn-peek-expand'),
  btnPeekClose: $('btn-peek-close'),
  peekWebviewHost: $('peek-webview-host'),
  readerOverlay: $('reader-overlay'),
  readerSourceHost: $('reader-source-host'),
  readerFontDec: $('reader-font-dec'),
  readerFontInc: $('reader-font-inc'),
  readerThemeDark: $('reader-theme-dark'),
  readerThemeSepia: $('reader-theme-sepia'),
  readerThemeLight: $('reader-theme-light'),
  btnReaderCopyMd: $('btn-reader-copy-md'),
  btnReaderClose: $('btn-reader-close'),
  readerArticle: $('reader-article'),
  // 密码健康体检模态框
  healthModal: $('health-modal'),
  healthScoreBadge: $('health-score-badge'),
  healthSummary: $('health-summary'),
  healthBody: $('health-body'),
  btnCloseHealthModal: $('btn-close-health-modal'),
  // 自定义确认框与加密备份口令框
  confirmModal: $('confirm-modal'),
  confirmModalTitle: $('confirm-modal-title'),
  confirmModalMessage: $('confirm-modal-message'),
  btnCloseConfirmModal: $('btn-close-confirm-modal'),
  btnConfirmCancel: $('btn-confirm-cancel'),
  btnConfirmOk: $('btn-confirm-ok'),
  passphraseModal: $('passphrase-modal'),
  passphraseModalTitle: $('passphrase-modal-title'),
  passphraseModalDesc: $('passphrase-modal-desc'),
  btnClosePassphraseModal: $('btn-close-passphrase-modal'),
  passphraseForm: $('passphrase-form'),
  passphraseInput: $('passphrase-input'),
  passphraseConfirmGroup: $('passphrase-confirm-group'),
  passphraseConfirm: $('passphrase-confirm'),
  passphraseError: $('passphrase-error'),
  btnCancelPassphrase: $('btn-cancel-passphrase'),
  btnSubmitPassphrase: $('btn-submit-passphrase'),
  // Find bar & Screenshot & Image Viewer
  findBar: $('find-bar'),
  findInput: $('find-input'),
  findCount: $('find-count'),
  btnFindPrev: $('btn-find-prev'),
  btnFindNext: $('btn-find-next'),
  btnFindClose: $('btn-find-close'),
  screenshotPreview: $('screenshot-preview'),
  screenshotThumb: $('screenshot-thumb'),
  btnSsClose: $('btn-ss-close'),
  btnSsEdit: $('btn-ss-edit'),
  btnSsCopy: $('btn-ss-copy'),
  btnSsSave: $('btn-ss-save'),
  // Split View & Notes & Spotlight
  splitResizer: $('split-resizer'),
  splitPane: $('split-pane'),
  btnSplitBack: $('btn-split-back'),
  btnSplitReload: $('btn-split-reload'),
  splitUrlInput: $('split-url-input'),
  btnSplitClose: $('btn-split-close'),
  splitWebviewHost: $('split-webview-host'),
  notesPanel: $('notes-panel'),
  notesTextarea: $('notes-textarea'),
  notesStatus: $('notes-status'),
  btnNotesCopy: $('btn-notes-copy'),
  btnNotesClose: $('btn-notes-close'),
  btnNotesClear: $('btn-notes-clear'),
  spotlightModal: $('spotlight-modal'),
  spotlightInput: $('spotlight-input'),
  spotlightResults: $('spotlight-results'),
  // Vault Lock & Strong Password Generator
  vaultLockModal: $('vault-lock-modal'),
  vaultLockTitle: $('vault-lock-title'),
  vaultLockDesc: $('vault-lock-desc'),
  btnCloseVaultLock: $('btn-close-vault-lock'),
  vaultLockForm: $('vault-lock-form'),
  vaultLockInput: $('vault-lock-input'),
  vaultLockConfirmGroup: $('vault-lock-confirm-group'),
  vaultLockConfirm: $('vault-lock-confirm'),
  vaultLockTimeoutGroup: $('vault-lock-timeout-group'),
  vaultLockTimeout: $('vault-lock-timeout'),
  vaultLockError: $('vault-lock-error'),
  btnCancelVaultLock: $('btn-cancel-vault-lock'),
  btnSubmitVaultLock: $('btn-submit-vault-lock'),
  strongPwModal: $('strong-pw-modal'),
  btnCloseStrongPw: $('btn-close-strong-pw'),
  strongPwForm: $('strong-pw-form'),
  genPwOutput: $('gen-pw-output'),
  btnGenPwRefresh: $('btn-gen-pw-refresh'),
  btnGenPwCopy: $('btn-gen-pw-copy'),
  genStrengthBar: $('gen-strength-bar'),
  genStrengthText: $('gen-strength-text'),
  genLenVal: $('gen-len-val'),
  genLenRange: $('gen-len-range'),
  genOptUpper: $('gen-opt-upper'),
  genOptLower: $('gen-opt-lower'),
  genOptNum: $('gen-opt-num'),
  genOptSym: $('gen-opt-sym'),
  genSiteTitle: $('gen-site-title'),
  genSiteUrl: $('gen-site-url'),
  genSiteUser: $('gen-site-user'),
  btnCancelStrongPw: $('btn-cancel-strong-pw'),
  imageViewerModal: $('image-viewer-modal'),
  imageViewerStage: $('image-viewer-stage'),
  imageViewerImg: $('image-viewer-img'),
  btnIvCloseTop: $('btn-iv-close-top'),
  btnIvZoomOut: $('btn-iv-zoom-out'),
  ivZoomLabel: $('iv-zoom-label'),
  btnIvZoomIn: $('btn-iv-zoom-in'),
  btnIvRotLeft: $('btn-iv-rot-left'),
  btnIvRotRight: $('btn-iv-rot-right'),
  btnIvFlipH: $('btn-iv-flip-h'),
  btnIvReset: $('btn-iv-reset'),
  btnIvCopy: $('btn-iv-copy'),
  btnIvSave: $('btn-iv-save'),
  toastContainer: $('toast-container')
};

function bindBackdropClose(backdropEl, closer) {
  if (!backdropEl) return;
  let downOnBackdrop = false;
  backdropEl.addEventListener('mousedown', (e) => {
    downOnBackdrop = e.target === backdropEl;
  });
  backdropEl.addEventListener('click', (e) => {
    const shouldClose = downOnBackdrop && e.target === backdropEl;
    downOnBackdrop = false;
    if (shouldClose) closer();
  });
}

function showToast(message, type = 'info') {
  const toast = document.createElement('div');
  toast.className = `toast ${type}`;
  toast.textContent = message;
  els.toastContainer.appendChild(toast);
  setTimeout(() => {
    toast.style.opacity = '0';
    toast.style.transition = 'opacity 0.25s';
    setTimeout(() => toast.remove(), 260);
  }, 2400);
}

let confirmResolver = null;
function showConfirm(message, title = '确认操作') {
  return new Promise((resolve) => {
    if (confirmResolver) confirmResolver(false);
    confirmResolver = resolve;
    els.confirmModalTitle.textContent = title;
    els.confirmModalMessage.textContent = message;
    els.confirmModal.classList.remove('hidden');
    els.btnConfirmOk.focus();
  });
}

function closeConfirmModal(result = false) {
  els.confirmModal.classList.add('hidden');
  if (confirmResolver) {
    const fn = confirmResolver;
    confirmResolver = null;
    fn(Boolean(result));
  }
}

let passphraseCallback = null;
let passphraseRequireConfirm = true;
function openPassphraseModal({ title, desc, requireConfirm = true, submitText = '确定', onSubmit }) {
  passphraseCallback = onSubmit;
  passphraseRequireConfirm = requireConfirm;
  els.passphraseModalTitle.textContent = title || '输入备份口令';
  els.passphraseModalDesc.textContent = desc || '';
  els.passphraseInput.value = '';
  els.passphraseConfirm.value = '';
  els.passphraseError.classList.add('hidden');
  els.passphraseConfirmGroup.classList.toggle('hidden', !requireConfirm);
  els.btnSubmitPassphrase.textContent = submitText;
  els.passphraseModal.classList.remove('hidden');
  els.passphraseInput.focus();
}

function closePassphraseModal() {
  els.passphraseModal.classList.add('hidden');
  passphraseCallback = null;
}

function buildCurrentSessionTabsList() {
  return state.tabs
    .filter((t) => t.url && /^https?:\/\//i.test(t.url))
    .map((t) => ({
      url: t.url,
      title: t.title || '',
      pinned: Boolean(t.pinned),
      workspaceId: t.workspaceId || 'ws-default',
      containerId: t.containerId || '',
      customLabel: t.containerId ? String(t.customLabel || '') : ''
    }));
}

function scheduleSaveSessionTabs() {
  if (state.isIncognito) return;
  clearTimeout(state.sessionSaveTimer);
  state.sessionSaveTimer = setTimeout(() => {
    api.saveLastSessionTabs(buildCurrentSessionTabsList()).catch(() => {});
  }, 500);
}

// Safari 风格 2px 极细加载进度条
function updateLoadProgressBar(isLoading) {
  if (!els.pageLoadProgress) return;
  clearInterval(state.loadProgressTimer);
  if (isLoading) {
    let pct = 22;
    els.pageLoadProgress.classList.add('active');
    els.pageLoadProgress.style.width = `${pct}%`;
    state.loadProgressTimer = setInterval(() => {
      pct = Math.min(88, pct + Math.max(1.5, (90 - pct) * 0.12));
      els.pageLoadProgress.style.width = `${pct.toFixed(1)}%`;
    }, 220);
  } else {
    if (els.pageLoadProgress.classList.contains('active')) {
      els.pageLoadProgress.style.width = '100%';
      setTimeout(() => {
        els.pageLoadProgress.classList.remove('active');
        setTimeout(() => {
          if (!els.pageLoadProgress.classList.contains('active')) {
            els.pageLoadProgress.style.width = '0%';
          }
        }, 220);
      }, 180);
    }
  }
}

function getHostKey(url) {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return '';
  }
}

async function applySitePrefsToTab(tab) {
  if (!tab || !tab.url) return;
  const host = getHostKey(tab.url);
  if (!host) return;
  const pref = state.sitePrefs[host];
  if (!pref) return;
  if (typeof pref.zoomFactor === 'number' && pref.zoomFactor !== tab.zoomFactor) {
    tab.zoomFactor = pref.zoomFactor;
    if (tab.webview) {
      try { tab.webview.setZoomFactor(pref.zoomFactor); } catch {}
    }
  }
  if (typeof pref.darkReader === 'boolean' && pref.darkReader !== tab.darkReader) {
    tab.darkReader = pref.darkReader;
    if (tab.webview) {
      await applyDarkReaderToTab(tab, tab.darkReader);
    }
  }
}

const SUPER_COPY_TRACKING_PARAMS = new Set([
  'utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'utm_id', 'utm_name', 'utm_reader',
  'fbclid', 'gclid', 'dclid', 'msclkid', 'yclid', 'igshid', 'mc_cid', 'mc_eid', '_hsenc', '_hsmi',
  'spm', 'spm_id_from', 'vd_source', 'from_spmid', 'share_source', 'share_medium', 'share_token',
  'share_from', 'share_plat', 'buvid', 'mid', 'up_id', 'is_story_h5', 'ref', 'ref_src', 'ref_url',
  'si', 'feature', 'pp', 'ab_channel', 'nsukey', 'scene', 'subscene', 'clicktime', 'enterid'
]);

function cleanTrackingUrl(rawUrl) {
  const str = String(rawUrl || '').trim();
  if (!str) return { url: '', removedCount: 0 };
  try {
    const u = new URL(str);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return { url: str, removedCount: 0 };
    let removedCount = 0;
    for (const key of [...u.searchParams.keys()]) {
      const low = key.toLowerCase();
      if (SUPER_COPY_TRACKING_PARAMS.has(low) || low.startsWith('utm_')) {
        u.searchParams.delete(key);
        removedCount++;
      }
    }
    return { url: u.toString(), removedCount };
  } catch {
    return { url: str, removedCount: 0 };
  }
}

async function copyCurrentPageLink(asMarkdown = false) {
  const tab = getActiveTab();
  if (!tab || !tab.url) {
    showToast('当前没有可复制的网页链接');
    return;
  }
  const { url: cleanUrl, removedCount } = cleanTrackingUrl(tab.url);
  const stripNote = removedCount > 0 ? `（已自动清理 ${removedCount} 个追踪参数）` : '';
  if (asMarkdown) {
    const cleanTitle = (tab.title || extractDomainLabel(cleanUrl) || cleanUrl).replace(/[\[\]]/g, '');
    await api.copyText(`[${cleanTitle}](${cleanUrl})`);
    showToast(`已复制纯净 Markdown 链接${stripNote}`, 'success');
  } else {
    await api.copyText(cleanUrl);
    showToast(`已复制纯净链接${stripNote}`, 'success');
  }
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function resolveNavigationInput(raw) {
  const input = String(raw || '').trim();
  if (!input) return '';
  if (/^https?:\/\//i.test(input) || /^file:\/\//i.test(input)) {
    return input;
  }
  // 本地地址或域名判断
  if (
    /^localhost(:\d+)?(\/.*)?$/i.test(input) ||
    /^\d{1,3}(\.\d{1,3}){3}(:\d+)?(\/.*)?$/.test(input) ||
    (/^[^\s]+\.[^\s]{2,}$/.test(input) && !input.includes(' '))
  ) {
    return 'https://' + input;
  }
  const engine = SEARCH_ENGINES[state.settings.searchEngine] || SEARCH_ENGINES.bing;
  return engine(input);
}

const CLIENT_GENERIC_ENTRY_SEGMENTS = new Set([
  'login', 'signin', 'sign-in', 'logout', 'signout', 'auth', 'oauth', 'oauth2', 'sso',
  'index', 'home', 'main', 'default', 'portal', 'user', 'users', 'account', 'accounts',
  'session', 'register', 'signup', 'sign-up', 'api', 'static', 'assets', 'public',
  'page', 'pages', 'web', 'app'
]);

function parseSiteIdentityClient(inputUrl, matchScope = '') {
  const scope = matchScope === 'app' || matchScope === 'origin' || matchScope === 'host' ? matchScope : '';
  if (!inputUrl) {
    return { host: '', port: '', hostPort: '', appPrefix: '', scope, effectiveScope: scope || 'origin', siteKey: '' };
  }
  let raw = String(inputUrl).trim();
  if (!raw) {
    return { host: '', port: '', hostPort: '', appPrefix: '', scope, effectiveScope: scope || 'origin', siteKey: '' };
  }
  if (!/^[a-zA-Z][a-zA-Z\d+\-.]*:\/\//.test(raw)) {
    raw = 'https://' + raw;
  }
  try {
    const parsed = new URL(raw);
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    const rawPort = parsed.port || '';
    const isDefaultPort = (parsed.protocol === 'http:' && rawPort === '80') || (parsed.protocol === 'https:' && rawPort === '443');
    const port = isDefaultPort ? '' : rawPort;
    const hostPort = port ? `${host}:${port}` : host;
    const segs = String(parsed.pathname || '').split('/').filter(Boolean);
    const first = segs.length > 0 ? segs[0].toLowerCase() : '';
    const appPrefix = first && !first.includes('.') && !CLIENT_GENERIC_ENTRY_SEGMENTS.has(first) ? `/${first}` : '';
    const effectiveScope = scope || (appPrefix ? 'app' : 'origin');
    const siteKey =
      effectiveScope === 'host' ? host : effectiveScope === 'app' && appPrefix ? `${hostPort}${appPrefix}` : hostPort;
    return { host, port, hostPort, appPrefix, scope, effectiveScope, siteKey };
  } catch {
    const host = extractDomainLabel(inputUrl).toLowerCase();
    return { host, port: '', hostPort: host, appPrefix: '', scope, effectiveScope: scope || 'origin', siteKey: host };
  }
}

function extractDomainLabel(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

function getActiveTab() {
  return state.tabs.find((t) => t.id === state.activeTabId) || null;
}

// ==================== 标签页管理 ====================
let tabSeq = 1;

function getWorkspaceTabs(wsId = state.activeWorkspaceId) {
  return state.tabs.filter((t) => (t.workspaceId || 'ws-default') === wsId);
}

const TAB_CONTAINERS = {
  prod: { id: 'prod', name: '生产', color: '#ef4444', partition: 'persist:orbit-container-prod' },
  test: { id: 'test', name: '测试', color: '#10b981', partition: 'persist:orbit-container-test' },
  bank: { id: 'bank', name: '第三方', color: '#3b82f6', partition: 'persist:orbit-container-bank' },
  temp: { id: 'temp', name: '独立多开', color: '#a855f7', partition: '' }
};
let tempContainerSeq = 1;

function getContainerTabs(workspaceId = state.activeWorkspaceId) {
  return getWorkspaceTabs(workspaceId).filter((tab) => Boolean(tab.containerId));
}

function selectContainerTab(tabId) {
  const tab = getContainerTabs().find((item) => item.id === tabId);
  return tab ? switchToTab(tab.id) : false;
}

function createTab(url = '', options = {}) {
  const id = `tab-${tabSeq++}`;
  const sourceTab = options.inheritContainerFrom;
  const inherited = sourceTab && state.tabs.includes(sourceTab) && Object.hasOwn(TAB_CONTAINERS, sourceTab.containerId) && sourceTab.partition ? sourceTab : null;
  const containerId = inherited ? inherited.containerId : options.containerId;
  const ctMeta = Object.hasOwn(TAB_CONTAINERS, containerId) ? TAB_CONTAINERS[containerId] : null;
  const isTempMulti = Boolean(ctMeta && !ctMeta.partition);
  const ctLabel = inherited ? inherited.containerName : isTempMulti ? `多开#${tempContainerSeq++}` : ctMeta ? ctMeta.name : '';
  const uniqueSession = () => globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const tabPartition = ctMeta
    ? inherited?.partition || (isTempMulti
      ? (state.isIncognito ? `temp-orbit-container-${id}-${uniqueSession()}` : `persist:orbit-temp-${id}-${uniqueSession()}`)
      : state.isIncognito ? `${state.partition}-container-${ctMeta.id}` : ctMeta.partition)
    : state.partition;
  const isLazy = Boolean(options.lazyLoad && url && options.background);
  const tab = {
    id,
    workspaceId: options.workspaceId || state.activeWorkspaceId || 'ws-default',
    containerId: ctMeta ? ctMeta.id : '',
    containerName: ctLabel,
    containerColor: ctMeta ? ctMeta.color : '',
    partition: tabPartition,
    customLabel: ctMeta ? String(options.customLabel || inherited?.customLabel || '').trim().slice(0, 16) : '',
    loggedInAccount: inherited?.loggedInAccount || '',
    title: options.savedTitle || (url ? extractDomainLabel(url) || '加载中...' : ctLabel ? `${ctLabel}容器` : '新标签页'),
    url: url || '',
    favicon: '',
    isLoading: Boolean(url) && !isLazy,
    pinned: Boolean(options.pinned),
    hasPasswordField: false,
    hasUsernameField: false,
    zoomFactor: Number(state.settings && state.settings.defaultZoom) || 1,
    autoRefreshMin: 0,
    autoRefreshNextAt: 0,
    lastActiveAt: Date.now(),
    hibernated: isLazy,
    isAudible: false,
    isMuted: false,
    darkReader: false,
    darkCssKey: null,
    webview: null
  };

  if (options.autoFillAccount) {
    state.pendingAutoFillByTab.set(id, {
      accountId: options.autoFillAccount.id,
      autoSubmit: false
    });
  }

  if (tab.pinned) {
    const firstUnpinned = state.tabs.findIndex((t) => !t.pinned);
    if (firstUnpinned === -1) state.tabs.push(tab);
    else state.tabs.splice(firstUnpinned, 0, tab);
  } else {
    state.tabs.push(tab);
  }
  if (url && !isLazy) {
    ensureTabWebview(tab, url);
  }

  if (!options.background) {
    switchToTab(id);
  } else {
    renderTabs();
  }
  scheduleSaveSessionTabs();
  return tab;
}

function createTabFromOpenRequest(payload) {
  if (typeof payload === 'string') return createTab(payload);
  if (!payload || !payload.url) return null;
  const sourceTab = payload.sourceWcId ? state.tabs.find((tab) => {
    try { return tab.webview?.getWebContentsId() === payload.sourceWcId; } catch { return false; }
  }) : null;
  return createTab(payload.url, {
    background: Boolean(payload.background),
    workspaceId: sourceTab?.workspaceId,
    // 网站在新标签页打开登录/业务页面时，应沿用来源容器的会话，而不是落入普通浏览器。
    inheritContainerFrom: sourceTab?.containerId ? sourceTab : null
  });
}

function ensureTabWebview(tab, targetUrl) {
  if (tab.webview) {
    if (targetUrl) tab.webview.loadURL(targetUrl);
    return tab.webview;
  }

  const wv = document.createElement('webview');
  wv.setAttribute('preload', state.webviewPreload);
  wv.setAttribute('allowpopups', 'true');
  wv.setAttribute('plugins', '');
  wv.setAttribute('partition', tab.partition || state.partition);
  if (targetUrl) {
    wv.setAttribute('src', targetUrl);
    startTabLoadingOverlay(tab);
  }

  wv.addEventListener('did-start-loading', () => {
    tab.isLoading = true;
    renderTabs();
    if (tab.id === state.activeTabId) {
      updateNavControls();
      updateLoadProgressBar(true);
      updateOrbitLoadingOverlay();
    }
  });

  wv.addEventListener('did-stop-loading', async () => {
    tab.isLoading = false;
    tab.isInitialLoading = false;
    clearTimeout(tab.loadingGuardTimer);
    tab.url = wv.getURL();
    tab.title = wv.getTitle() || extractDomainLabel(tab.url) || '网页';
    if (!state.isIncognito && tab.url && /^https?:\/\//i.test(tab.url)) {
      api.addHistory({ title: tab.title, url: tab.url }).catch(() => {});
    }
    await applySitePrefsToTab(tab);
    applyZappedToTab(tab);
    try {
      wv.send('vault:set-gestures', state.settings.mouseGesturesEnabled !== false);
    } catch {}
    if (tab.zoomFactor && tab.zoomFactor !== 1) {
      try { wv.setZoomFactor(tab.zoomFactor); } catch {}
    }
    if (tab.darkReader) {
      applyDarkReaderToTab(tab, true);
    }
    renderTabs();
    if (tab.id === state.activeTabId) {
      updateNavControls();
      updateLoadProgressBar(false);
      updateOrbitLoadingOverlay();
      refreshCurrentSiteMatches();
    }
    // 如果是通过密码库“打开并填充”进入的，页面加载完通过主进程安全填充
    if (state.pendingAutoFillByTab.has(tab.id)) {
      const pending = state.pendingAutoFillByTab.get(tab.id);
      setTimeout(() => {
        if (!state.pendingAutoFillByTab.has(tab.id)) return;
        try {
          const wcId = wv.getWebContentsId();
          api.fillAccount({ wcId, accountId: pending.accountId, autoSubmit: Boolean(pending.autoSubmit) }).then((res) => {
            if (res && res.needUnlock) {
              openVaultLockModal('auto', () => {
                api.fillAccount({ wcId, accountId: pending.accountId, autoSubmit: Boolean(pending.autoSubmit) });
              });
            }
          });
        } catch {}
      }, 650);
    }
    scheduleSaveSessionTabs();
  });

  wv.addEventListener('page-title-updated', (e) => {
    tab.title = e.title || tab.title;
    renderTabs();
  });

  wv.addEventListener('page-favicon-updated', (e) => {
    if (e.favicons && e.favicons.length > 0) {
      tab.favicon = e.favicons[0];
      renderTabs();
      if (tab.url && /^https?:\/\//i.test(tab.url)) {
        captureAndCacheSiteFavicon(tab.url, e.favicons[0]).catch(() => {});
      }
    }
  });

  wv.addEventListener('did-fail-load', (e) => {
    // 忽略 -3 (ERR_ABORTED，通常是页面重定向或主动停止加载)
    if (!e.isMainFrame || e.errorCode === -3) return;
    tab.isInitialLoading = false;
    tab.isLoading = false;
    clearTimeout(tab.loadingGuardTimer);
    tab.loadError = {
      code: e.errorCode,
      desc: e.errorDescription || `ERROR_${e.errorCode}`,
      url: e.validatedURL || tab.url || ''
    };
    if (tab.id === state.activeTabId) {
      updateOrbitLoadingOverlay();
      updateNavControls();
      updateLoadProgressBar(false);
    }
  });

  // Sidekick 风格单标签进程崩溃隔离自愈：仅恢复当前崩溃标签，绝不拖垮整个浏览器
  wv.addEventListener('render-process-gone', (e) => {
    const reason = (e && e.reason) || 'crashed';
    if (reason === 'clean-exit') return;
    tab.isInitialLoading = false;
    tab.isLoading = false;
    clearTimeout(tab.loadingGuardTimer);
    try {
      wv.remove();
    } catch {}
    tab.webview = null;
    tab.hibernated = true;
    tab.loadError = {
      code: -999,
      desc: `单标签进程异常退出 (${reason}) · 其他标签页与工作空间不受影响`,
      url: tab.url || ''
    };
    renderTabs();
    if (tab.id === state.activeTabId) {
      updateOrbitLoadingOverlay();
      updateNavControls();
      updateLoadProgressBar(false);
    }
  });

  wv.addEventListener('did-navigate', (e) => {
    tab.url = e.url;
    tab.hasPasswordField = false;
    tab.hasUsernameField = false;
    if (tab.id === state.activeTabId) {
      updateNavControls();
      refreshCurrentSiteMatches();
    }
  });

  wv.addEventListener('did-navigate-in-page', (e) => {
    tab.url = e.url;
    if (tab.id === state.activeTabId) {
      updateNavControls();
      refreshCurrentSiteMatches();
    }
  });

  wv.addEventListener('media-started-playing', () => {
    tab.isAudible = true;
    renderTabs();
  });

  wv.addEventListener('media-paused', () => {
    setTimeout(() => {
      try {
        tab.isAudible = wv.isCurrentlyAudible ? wv.isCurrentlyAudible() : false;
      } catch {
        tab.isAudible = false;
      }
      renderTabs();
    }, 300);
  });

  wv.addEventListener('found-in-page', (e) => {
    if (tab.id !== state.activeTabId) return;
    const res = e.result || {};
    if (res.matches > 0) {
      els.findCount.textContent = `${res.activeMatchOrdinal}/${res.matches}`;
    } else {
      els.findCount.textContent = '0/0';
    }
  });

  wv.addEventListener('ipc-message', async (event) => {
    const channel = event.channel;
    const payload = event.args[0] || {};

    if (channel === 'vault:webview-mousedown') {
      closeAllPopovers();
      hideAllBookmarkFlyouts();
      return;
    }

    if (channel === 'vault:open-image' && payload.src) {
      openImageViewer(payload.src);
      return;
    }

    if (channel === 'vault:peek-link' && payload.url) {
      openPeekModal(payload.url);
      return;
    }

    if (channel === 'rdp:toggle-zen') {
      toggleZenMode();
      setTimeout(() => {
        try { wv.send('viewport:sync-size'); } catch {}
      }, 160);
      return;
    }

    if (channel === 'rdp:set-zoom' && typeof payload.zoom === 'number') {
      const z = Math.min(2.0, Math.max(0.5, payload.zoom));
      tab.zoomFactor = z;
      try { wv.setZoomFactor(z); } catch {}
      if (tab.id === state.activeTabId) updateNavControls();
      return;
    }

    if (channel === 'vault:reader-extracted') {
      renderReaderOverlay(payload);
      return;
    }

    if (channel === 'vault:zapped-element' && payload.selector) {
      const host = getHostKey(payload.url || tab.url);
      if (host) {
        const list = await api.addZappedSelector(host, payload.selector);
        state.zappedSelectors[host] = list;
        applyZappedToTab(tab);
        updateAdBlockUI();
        showToast('已永久隐藏该页面元素（下次打开自动生效）', 'success');
      }
      return;
    }

    if (channel === 'vault:zapper-closed') {
      state.zapperActive = false;
      updateAdBlockUI();
      return;
    }

    if (channel === 'vault:mouse-gesture' && payload.action) {
      if (tab.id !== state.activeTabId) return;
      if (payload.action === 'back' && tab.webview?.canGoBack()) tab.webview.goBack();
      else if (payload.action === 'forward' && tab.webview?.canGoForward()) tab.webview.goForward();
      else if (payload.action === 'reload' && tab.webview) tab.webview.reload();
      else if (payload.action === 'close-tab') {
        if (tab.pinned) showToast('固定标签页已锁定防误关');
        else closeTab(tab.id);
      }
      return;
    }

    if (channel === 'vault:wheel-zoom' && typeof payload.delta === 'number') {
      if (tab.id === state.activeTabId) adjustTabZoom(payload.delta);
      return;
    }

    if (channel === 'vault:form-status') {
      tab.hasPasswordField = Boolean(payload.hasPasswordField);
      tab.hasUsernameField = Boolean(payload.hasUsernameField);
      if (tab.id === state.activeTabId) {
        updateSiteVaultButton();
      }
      // 如果有待自动填充任务，检测到密码框立即通过主进程执行一次填充并清除任务
      if (tab.hasPasswordField && state.pendingAutoFillByTab.has(tab.id)) {
        const pending = state.pendingAutoFillByTab.get(tab.id);
        state.pendingAutoFillByTab.delete(tab.id);
        try {
          const wcId = wv.getWebContentsId();
          const res = await api.fillAccount({
            wcId,
            accountId: pending.accountId,
            autoSubmit: Boolean(pending.autoSubmit)
          });
          if (res && res.needUnlock) {
            openVaultLockModal('auto', () => {
              api.fillAccount({ wcId, accountId: pending.accountId, autoSubmit: Boolean(pending.autoSubmit) });
            });
          }
        } catch {}
      }
    } else if (channel === 'vault:credentials-captured') {
      if (payload && payload.username) {
        tab.loggedInAccount = String(payload.username).trim();
        renderTabs();
      }
      await handleCredentialsCaptured(payload, tab);
    } else if (channel === 'vault:totp-fill-result') {
      if (payload.filled) {
        showToast(`已自动填入 2FA 动态码：${payload.code}`, 'success');
      } else {
        await api.copySecret(payload.code, 30);
        showToast(`未检测到验证码框，已复制 2FA 码 ${payload.code} 到剪贴板`, 'info');
      }
    } else if (channel === 'vault:fill-result') {
      if (payload.filled) {
        if (payload.filledUsername && payload.filledPassword) {
          showToast('已一键填充账号和密码', 'success');
        } else if (payload.filledUsername) {
          showToast('已填充账号（进入下一步后可再点填充密码）', 'success');
        } else {
          showToast('已填充密码', 'success');
        }
      } else {
        showToast('当前页面未检测到可填写的登录输入框，可点击“复制密码”手动粘贴', 'error');
      }
    }
  });

  els.webviewsContainer.appendChild(wv);
  tab.webview = wv;
  return wv;
}

function syncBookmarksDockForView() {
  if (!els.bookmarksSidebar || !els.btnToggleBookmarks) return;
  const active = getActiveTab();
  const isHome = !active || !active.url;
  const open = isHome ? Boolean(state.homeBookmarksOpen) : state.settings.bookmarksSidebarOpen !== false;
  els.bookmarksSidebar.classList.toggle('open', open);
  els.btnToggleBookmarks.classList.toggle('active', open);
}

function describeLoadError(err) {
  const desc = String(err?.desc || '').toUpperCase();
  if (desc.includes('NAME_NOT_RESOLVED')) {
    return { title: '域名无法解析', detail: '未找到该域名对应的服务器地址，请检查网址拼写或 DNS 配置。' };
  }
  if (desc.includes('TIMED_OUT')) {
    return { title: '连接超时', detail: '目标服务器响应时间过长，请检查 VPN 通道、防火墙策略或内网连通性。' };
  }
  if (desc.includes('CONNECTION_REFUSED')) {
    return { title: '目标端口拒绝连接', detail: '服务器已可达但拒绝了当前端口请求，请确认对应服务进程是否已启动。' };
  }
  if (desc.includes('INTERNET_DISCONNECTED') || desc.includes('NETWORK_CHANGED')) {
    return { title: '网络连接已断开', detail: '当前设备似乎未接入网络，请检查网线、Wi-Fi 或代理设置。' };
  }
  if (desc.includes('CERT_')) {
    return { title: 'SSL 证书校验未通过', detail: '目标站点的 HTTPS 证书无效、过期或未受信任。' };
  }
  if (desc.includes('CONNECTION_RESET') || desc.includes('CONNECTION_CLOSED')) {
    return { title: '连接被远程重置', detail: '通信过程中连接意外中断，可稍后重试或检查网关代理状态。' };
  }
  return { title: '目标页面暂时无法访问', detail: '请检查网络连接、VPN 通道或目标服务端口状态后重试。' };
}

function startTabLoadingOverlay(tab) {
  if (!tab) return;
  tab.loadError = null;
  tab.isInitialLoading = true;
  clearTimeout(tab.loadingGuardTimer);
  tab.loadingGuardTimer = setTimeout(() => {
    tab.isInitialLoading = false;
    updateOrbitLoadingOverlay();
  }, 10000);
  if (tab.id === state.activeTabId) updateOrbitLoadingOverlay();
}

function reloadActiveTab() {
  const tab = getActiveTab();
  if (!tab?.webview) return;
  startTabLoadingOverlay(tab);
  tab.webview.reload();
}

function updateOrbitLoadingOverlay() {
  const active = getActiveTab();
  if (els.orbitLoadingOverlay) {
    const showLoad = Boolean(active && active.url && active.isInitialLoading && !active.loadError);
    els.orbitLoadingOverlay.classList.toggle('hidden', !showLoad);
    if (showLoad && els.orbitLoadingHost) {
      const label = extractDomainLabel(active.url) || active.url;
      els.orbitLoadingHost.textContent = `正在加载 ${label}…`;
    }
  }
  if (els.orbitErrorOverlay) {
    const showErr = Boolean(active && active.loadError);
    els.orbitErrorOverlay.classList.toggle('hidden', !showErr);
    if (showErr) {
      const info = describeLoadError(active.loadError);
      if (els.orbitErrTitle) els.orbitErrTitle.textContent = info.title;
      if (els.orbitErrDesc) els.orbitErrDesc.textContent = info.detail;
      if (els.orbitErrCode) els.orbitErrCode.textContent = `${active.loadError.desc} (${active.loadError.code})`;
      if (els.orbitErrUrl) els.orbitErrUrl.textContent = active.loadError.url || active.url || '';
      if (els.btnErrBack) {
        let canBack = false;
        try {
          canBack = Boolean(active.webview && active.webview.canGoBack());
        } catch {}
        els.btnErrBack.classList.toggle('hidden', !canBack);
      }
    }
  }
}

function openNewTabBySetting() {
  const mode = (state.settings && state.settings.newTabMode) || 'blank';
  if (mode === 'workspace') {
    showWorkspaceHome({ focusSearch: true });
    return;
  }
  if (mode === 'custom') {
    const customUrl = resolveNavigationInput((state.settings && state.settings.newTabCustomUrl) || '');
    if (customUrl) {
      createTab(customUrl);
      return;
    }
  }
  createTab('');
}

function showWorkspaceHome({ focusSearch = false, workspaceId = null } = {}) {
  if (workspaceId) {
    state.activeWorkspaceId = workspaceId;
  }
  state.activeTabId = null;
  closeAllPopovers();
  closeFindBar();

  for (const t of state.tabs) {
    if (t.webview) {
      t.webview.classList.remove('active');
    }
  }

  els.newtabView.classList.remove('hidden');
  if (els.blankTabView) els.blankTabView.classList.add('hidden');
  updateOrbitLoadingOverlay();
  const ambient = document.querySelector('.ambient-backdrop');
  if (ambient) ambient.style.display = '';

  renderTabs();
  updateNavControls();
  updateLoadProgressBar(false);
  refreshCurrentSiteMatches();
  renderWorkspaceUI();
  syncBookmarksDockForView();

  if (focusSearch) {
    requestAnimationFrame(() => {
      if (els.newtabSearchInput) {
        els.newtabSearchInput.focus();
        els.newtabSearchInput.select();
      } else if (els.addressInput) {
        els.addressInput.focus();
        els.addressInput.select();
      }
    });
  }
}

function switchToTab(id) {
  const active = state.tabs.find((tab) => tab.id === id);
  if (!active) return false;
  state.activeWorkspaceId = active.workspaceId || 'ws-default';
  state.activeTabId = id;
  closeAllPopovers();
  closeFindBar();

  if (active) {
    active.lastActiveAt = Date.now();
    // 如果该标签页之前因闲置休眠释放了内存，切回来时自动唤醒恢复
    if (active.hibernated && active.url) {
      active.hibernated = false;
      ensureTabWebview(active, active.url);
    }
  }

  for (const t of state.tabs) {
    if (t.webview) {
      t.webview.classList.toggle('active', t.id === id);
    }
  }
  if (active && active.webview && typeof setTimeout === 'function') {
    setTimeout(() => {
      try {
        active.webview.send('viewport:sync-size');
      } catch {}
    }, 80);
  }

  const isHome = !active;
  const isBlankTab = Boolean(active && !active.url);
  els.newtabView.classList.toggle('hidden', !isHome);
  if (els.blankTabView) els.blankTabView.classList.toggle('hidden', !isBlankTab);
  // 浏览网页时关闭不可见的背景高斯模糊光晕层，大幅降低 GPU 与内存开销
  const ambient = document.querySelector('.ambient-backdrop');
  if (ambient) ambient.style.display = isHome ? '' : 'none';

  renderTabs();
  updateNavControls();
  updateLoadProgressBar(Boolean(active && active.isLoading));
  updateOrbitLoadingOverlay();
  refreshCurrentSiteMatches();
  renderWorkspaceUI();
  syncBookmarksDockForView();

  if (isBlankTab && els.blankTabInput) {
    requestAnimationFrame(() => {
      els.blankTabInput.value = '';
      els.blankTabInput.focus();
    });
  }
  return true;
}

function togglePinTab(tabId) {
  const idx = state.tabs.findIndex((t) => t.id === tabId);
  if (idx === -1) return;
  const [tab] = state.tabs.splice(idx, 1);
  tab.pinned = !tab.pinned;
  if (tab.pinned) {
    const firstUnpinned = state.tabs.findIndex((t) => !t.pinned);
    if (firstUnpinned === -1) state.tabs.push(tab);
    else state.tabs.splice(firstUnpinned, 0, tab);
  } else {
    const lastPinnedIdx = state.tabs.reduce((acc, t, i) => (t.pinned ? i : acc), -1);
    state.tabs.splice(lastPinnedIdx + 1, 0, tab);
  }
  renderTabs();
  scheduleSaveSessionTabs();
  showToast(tab.pinned ? '已固定标签页到最左侧（防误关/免休眠）' : '已取消固定标签页');
}

function switchTabByOffset(delta) {
  const wsTabs = getWorkspaceTabs();
  if (wsTabs.length <= 1) return;
  const idx = wsTabs.findIndex((t) => t.id === state.activeTabId);
  const next = (idx + delta + wsTabs.length) % wsTabs.length;
  switchToTab(wsTabs[next].id);
}

function switchTabByIndex(num) {
  const wsTabs = getWorkspaceTabs();
  if (wsTabs.length === 0) return;
  const targetIdx = num === 9 ? wsTabs.length - 1 : num - 1;
  if (targetIdx >= 0 && targetIdx < wsTabs.length) {
    switchToTab(wsTabs[targetIdx].id);
  }
}

function closeTab(id) {
  const idx = state.tabs.findIndex((t) => t.id === id);
  if (idx === -1) return;
  const [removed] = state.tabs.splice(idx, 1);
  if (removed.url) {
    state.closedTabs.unshift({ title: removed.title, url: removed.url });
    if (state.closedTabs.length > 30) state.closedTabs.pop();
  }
  if (removed.webview) {
    try {
      state.adBlockCounts.delete(removed.webview.getWebContentsId());
    } catch {}
    removed.webview.remove();
  }
  state.pendingAutoFillByTab.delete(id);

  const remainingInWs = getWorkspaceTabs(removed.workspaceId || state.activeWorkspaceId);
  scheduleSaveSessionTabs();

  if (state.activeTabId !== id) {
    renderTabs();
    return;
  }
  if (remainingInWs.length === 0) {
    showWorkspaceHome();
    return;
  }

  if (state.activeTabId === id) {
    const nextTab = remainingInWs[Math.max(0, remainingInWs.length - 1)];
    switchToTab(nextTab.id);
  } else {
    renderTabs();
  }
}

function navigateActiveTab(rawInput) {
  const url = resolveNavigationInput(rawInput);
  if (!url) return;
  hideAddressSuggestions();
  const active = getActiveTab();
  // 当前停留在固定「工作空间」主页（无活动标签页）时，访问网站自动新建标签页，保留工作空间
  if (!active) {
    createTab(url);
    return;
  }
  active.url = url;
  active.title = extractDomainLabel(url) || '加载中...';
  startTabLoadingOverlay(active);
  ensureTabWebview(active, url);
  active.webview.classList.add('active');
  els.newtabView.classList.add('hidden');
  if (els.blankTabView) els.blankTabView.classList.add('hidden');
  const ambient = document.querySelector('.ambient-backdrop');
  if (ambient) ambient.style.display = 'none';
  renderTabs();
  updateNavControls();
  updateOrbitLoadingOverlay();
  refreshCurrentSiteMatches();
  scheduleSaveSessionTabs();
}

// 点击书签/运维文档卡片时的打开方式：始终新建标签页，不覆盖工作空间或当前网页
function openBookmarkSmart(bmOrUrl, options = {}) {
  const isObj = bmOrUrl && typeof bmOrUrl === 'object';
  const url = isObj ? bmOrUrl.url : bmOrUrl;
  if (!url) return;
  const openInContainer = Boolean(options.forceContainer || (isObj && bmOrUrl.openInContainer));
  if (openInContainer) {
    createTab(url, { containerId: 'temp' });
    showToast('已在独立多开容器中打开（登录态完全隔离）', 'success');
  } else {
    createTab(url);
  }
}

function resolveSystemSiteName(tab) {
  if (!tab || !tab.url) return '';
  const host = String(extractDomainLabel(tab.url) || '').trim().toLowerCase();
  const hostNoPort = host.replace(/:\d+$/, '');
  const aliases = state.vaultSiteAliases || {};
  if (aliases[host]) return aliases[host];
  if (aliases[hostNoPort]) return aliases[hostNoPort];
  const opsItems = (state.opsBoard && state.opsBoard.items) || [];
  const matchedOps = opsItems.find((it) => {
    const ih = String(extractDomainLabel(it.url) || '').trim().toLowerCase();
    return ih && (ih === host || ih.replace(/:\d+$/, '') === hostNoPort);
  });
  if (matchedOps && matchedOps.title) return matchedOps.title;
  if (tab.title && tab.title !== '加载中...' && tab.title !== '新标签页') return tab.title;
  return host;
}

function bindTabRail() {
  const rail=$('tab-rail'), strip=els.tabsContainer, prev=$('rail-prev'), next=$('rail-next');
  let frame=0, activeId, reveal=false;
  function edges(){
    prev.disabled=strip.scrollLeft<=1;
    next.disabled=strip.scrollLeft+strip.clientWidth>=strip.scrollWidth-1;
  }
  function schedule(resized=false){
    reveal ||= resized || activeId!==state.activeTabId;
    activeId=state.activeTabId;
    if(frame)return;
    frame=requestAnimationFrame(()=>{
      frame=0;
      const buttons=prev.offsetWidth+next.offsetWidth;
      const overflow=strip.scrollWidth>strip.clientWidth+buttons+1;
      rail.classList.toggle('overflow',overflow);
      const active=strip.querySelector('.tab-item.active');
      if(reveal && active && overflow){
        const rect=active.getBoundingClientRect(), view=strip.getBoundingClientRect();
        if(rect.left<view.left)strip.scrollLeft+=rect.left-view.left;
        else if(rect.right>view.right)strip.scrollLeft+=rect.right-view.right;
      }
      reveal=false;
      edges();
    });
  }
  strip.addEventListener('scroll',edges,{passive:true});
  strip.addEventListener('wheel',e=>{
    if(e.ctrlKey || e.metaKey || Math.abs(e.deltaX)>=Math.abs(e.deltaY) || strip.scrollWidth<=strip.clientWidth)return;
    e.preventDefault();
    strip.scrollLeft+=e.deltaY*(e.deltaMode===1?32:e.deltaMode===2?strip.clientWidth:1);
  },{passive:false});
  for(const [button,dir] of [[prev,-1],[next,1]])button.addEventListener('click',()=>{
    strip.scrollBy({left:dir*Math.max(100,strip.clientWidth*.75),behavior:'smooth'});
  });
  new ResizeObserver(()=>schedule(true)).observe(rail);
  strip.refreshRail=schedule;
  schedule(true);
}

function renderTabs() {
  const railLeft=els.tabsContainer.scrollLeft;
  els.tabsContainer.innerHTML = '';
  const visibleTabs = getWorkspaceTabs();
  const containerTabs = getContainerTabs();
  const shouldFoldContainers = containerTabs.length >= 2;
  let stackInserted = false;

  for (const tab of visibleTabs) {
    if (shouldFoldContainers && tab.containerId) {
      if (!stackInserted) {
        stackInserted = true;
        const activeCt = containerTabs.find((t) => t.id === state.activeTabId) || containerTabs[0];
        const stackEl = document.createElement('div');
        stackEl.className = `tab-item tab-container-stack ${containerTabs.some((t) => t.id === state.activeTabId) ? 'active' : ''}`;
        stackEl.style.setProperty('--container-color', activeCt.containerColor || '#a855f7');
        stackEl.setAttribute('role', 'button');
        stackEl.tabIndex = 0;
        const label = activeCt.customLabel || activeCt.loggedInAccount || resolveSystemSiteName(activeCt) || activeCt.containerName || '多开容器';
        stackEl.title = `悬停或点击展开 ${containerTabs.length} 个独立多开容器扇形合集`;
        stackEl.innerHTML = `
          <span class="tcs-dot" style="background:${escapeHtml(activeCt.containerColor || '#a855f7')};"></span>
          <span class="tab-title">${escapeHtml(label)}</span>
          <span class="tcs-badge">${containerTabs.length}</span>
          <svg class="tcs-arrow" viewBox="0 0 12 12" fill="none"><path d="M3 4.5L6 7.5L9 4.5" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"/></svg>
        `;
        stackEl.addEventListener('mouseenter', () => {
          scheduleOpenContainerFan();
        });
        stackEl.addEventListener('mouseleave', () => {
          scheduleHideContainerFan();
        });
        stackEl.addEventListener('click', (e) => {
          e.stopPropagation();
          cancelContainerFanTimers();
          toggleContainerFanPanel();
        });
        stackEl.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            e.stopPropagation();
            toggleContainerFanPanel();
          }
        });
        els.tabsContainer.appendChild(stackEl);
      }
      continue;
    }

    const item = document.createElement('div');
    item.className = `tab-item ${tab.id === state.activeTabId ? 'active' : ''} ${tab.pinned ? 'pinned' : ''} ${tab.hibernated ? 'hibernated' : ''} ${tab.containerId ? 'is-container-tab' : ''}`;
    if (tab.containerColor) {
      item.style.setProperty('--container-color', tab.containerColor);
    }
    item.draggable = true;
    item.title = `${tab.containerName ? `[${tab.containerName}容器] ` : ''}${tab.pinned ? '📌 ' : ''}${tab.title || tab.url || '新标签页'}${tab.hibernated ? '（已休眠省内存，点击恢复）' : ''}`;

    item.addEventListener('dragstart', (e) => {
      state.draggingTabId = tab.id;
      item.classList.add('dragging');
      if (e.dataTransfer) {
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', tab.id);
      }
    });
    item.addEventListener('dragend', () => {
      state.draggingTabId = null;
      item.classList.remove('dragging');
      els.tabsContainer.querySelectorAll('.drag-over').forEach((n) => n.classList.remove('drag-over'));
    });
    item.addEventListener('dragover', (e) => {
      if (!state.draggingTabId || state.draggingTabId === tab.id) return;
      const src = state.tabs.find((t) => t.id === state.draggingTabId);
      if (!src || Boolean(src.pinned) !== Boolean(tab.pinned)) return;
      e.preventDefault();
      item.classList.add('drag-over');
    });
    item.addEventListener('dragleave', () => item.classList.remove('drag-over'));
    item.addEventListener('drop', (e) => {
      e.preventDefault();
      item.classList.remove('drag-over');
      if (!state.draggingTabId || state.draggingTabId === tab.id) return;
      const srcIdx = state.tabs.findIndex((t) => t.id === state.draggingTabId);
      const tgtIdx = state.tabs.findIndex((t) => t.id === tab.id);
      if (srcIdx === -1 || tgtIdx === -1) return;
      if (Boolean(state.tabs[srcIdx].pinned) !== Boolean(state.tabs[tgtIdx].pinned)) return;
      const [moved] = state.tabs.splice(srcIdx, 1);
      state.tabs.splice(tgtIdx, 0, moved);
      state.draggingTabId = null;
      renderTabs();
      scheduleSaveSessionTabs();
    });

    const iconHtml = tab.isLoading
      ? '<span class="tab-favicon"><svg viewBox="0 0 16 16" fill="none"><circle cx="8" cy="8" r="5.5" stroke="currentColor" stroke-width="1.5" stroke-dasharray="20 12"/></svg></span>'
      : tab.favicon
      ? `<span class="tab-favicon"><img src="${escapeHtml(tab.favicon)}" alt="" /></span>`
      : tab.url
      ? '<span class="tab-favicon"><svg viewBox="0 0 16 16" fill="none"><circle cx="8" cy="8" r="5.5" stroke="currentColor" stroke-width="1.35"/><path d="M2.8 8H13.2M8 2.5C9.5 4.2 10.2 6 10.2 8C10.2 10 9.5 11.8 8 13.5C6.5 11.8 5.8 10 5.8 8C5.8 6 6.5 4.2 8 2.5Z" stroke="currentColor" stroke-width="1.2"/></svg></span>'
      : '<span class="tab-favicon"><svg viewBox="0 0 16 16" fill="none"><path d="M3 7.5L8 3.2L13 7.5M4.5 6.5V12.5H11.5V6.5" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"/></svg></span>';

    const audioBtnHtml =
      tab.isAudible || tab.isMuted
        ? `<button class="tab-audio-btn ${tab.isMuted ? 'muted' : ''}" title="${tab.isMuted ? '取消静音' : '静音此标签页'}">
            ${
              tab.isMuted
                ? '<svg viewBox="0 0 16 16" fill="none"><path d="M3 6.2H5.8L9 3.5V12.5L5.8 9.8H3V6.2Z" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/><path d="M11 6L14 10M14 6L11 10" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>'
                : '<svg viewBox="0 0 16 16" fill="none"><path d="M3 6.2H5.8L9 3.5V12.5L5.8 9.8H3V6.2Z" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/><path d="M11.2 5.6C12.2 6.8 12.2 9.2 11.2 10.4" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>'
            }
          </button>`
        : '';

    item.innerHTML = `
      ${iconHtml}
      <span class="tab-title">${escapeHtml(tab.title || '新标签页')}</span>
      ${tab.autoRefreshMin > 0 ? `<span class="tab-ar-indicator" title="此标签每 ${Number(tab.autoRefreshMin)} 分钟自动刷新">↻</span>` : ''}
      ${tab.hibernated ? '<span class="tab-sleep-icon" title="已休眠释放内存">💤</span>' : ''}
      ${audioBtnHtml}
      <button class="tab-close" title="关闭标签页">✕</button>
    `;

    item.addEventListener('click', (e) => {
      if (e.target.closest('.tab-audio-btn')) {
        e.stopPropagation();
        if (tab.webview) {
          tab.isMuted = !tab.isMuted;
          tab.webview.setAudioMuted(tab.isMuted);
          renderTabs();
          showToast(tab.isMuted ? '已静音该标签页' : '已恢复标签页声音');
        }
      } else if (e.target.classList.contains('tab-close')) {
        e.stopPropagation();
        closeTab(tab.id);
      } else {
        switchToTab(tab.id);
      }
    });

    item.addEventListener('auxclick', (e) => {
      if (e.button === 1) {
        e.preventDefault();
        if (!tab.pinned) closeTab(tab.id);
      }
    });

    item.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      const wsTabs = getWorkspaceTabs();
      const idx = wsTabs.findIndex((t) => t.id === tab.id);
      api.showTabContextMenu({
        id: tab.id,
        hasUrl: Boolean(tab.url),
        isActive: tab.id === state.activeTabId,
        isPinned: Boolean(tab.pinned),
        isMuted: Boolean(tab.isMuted),
        hibernated: Boolean(tab.hibernated),
        totalTabs: wsTabs.length,
        hasRightTabs: idx !== -1 && idx < wsTabs.length - 1
      });
    });

    els.tabsContainer.appendChild(item);
  }
  els.tabsContainer.scrollLeft=railLeft;
  els.tabsContainer.refreshRail?.();
  const fanPanel = $('container-fan-panel');
  if (fanPanel && !fanPanel.classList.contains('hidden')) {
    if (containerTabs.length < 2) {
      fanPanel.classList.add('hidden');
    } else {
      renderContainerFanPanel();
    }
  }
}

let containerFanOpenTimer = null;
let containerFanHideTimer = null;

function cancelContainerFanTimers() {
  if (containerFanOpenTimer) {
    clearTimeout(containerFanOpenTimer);
    containerFanOpenTimer = null;
  }
  if (containerFanHideTimer) {
    clearTimeout(containerFanHideTimer);
    containerFanHideTimer = null;
  }
}

function scheduleOpenContainerFan() {
  if (containerFanHideTimer) {
    clearTimeout(containerFanHideTimer);
    containerFanHideTimer = null;
  }
  const panel = $('container-fan-panel');
  if (panel && !panel.classList.contains('hidden')) return;
  if (containerFanOpenTimer) clearTimeout(containerFanOpenTimer);
  containerFanOpenTimer = setTimeout(() => {
    containerFanOpenTimer = null;
    if (getContainerTabs().length >= 2) {
      toggleContainerFanPanel(true);
    }
  }, 110);
}

function scheduleHideContainerFan() {
  if (containerFanOpenTimer) {
    clearTimeout(containerFanOpenTimer);
    containerFanOpenTimer = null;
  }
  if (containerFanHideTimer) clearTimeout(containerFanHideTimer);
  containerFanHideTimer = setTimeout(() => {
    containerFanHideTimer = null;
    const panel = $('container-fan-panel');
    if (!panel || panel.classList.contains('hidden')) return;
    if (panel.querySelector('.cfan-rename-input')) return;
    toggleContainerFanPanel(false);
  }, 260);
}

function toggleContainerFanPanel(forceOpen = null) {
  const panel = $('container-fan-panel');
  if (!panel) return;
  const containerTabs = getContainerTabs();
  if (containerTabs.length === 0) {
    panel.classList.add('hidden');
    return;
  }
  const willOpen = forceOpen !== null ? forceOpen : panel.classList.contains('hidden');
  if (willOpen) {
    closeAllPopovers();
    renderContainerFanPanel(true);
    panel.classList.remove('hidden');
    positionContainerFanPanel();
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => positionContainerFanPanel());
    }
  } else {
    panel.classList.add('hidden');
  }
}

function positionContainerFanPanel() {
  const panel = $('container-fan-panel');
  if (!panel || panel.classList.contains('hidden')) return;
  const anchor = document.querySelector?.('.tab-container-stack');
  if (!anchor || typeof anchor.getBoundingClientRect !== 'function') return;
  const aRect = anchor.getBoundingClientRect();
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
  const pRect = typeof panel.getBoundingClientRect === 'function' ? panel.getBoundingClientRect() : { width: 460 };
  const panelW = pRect.width || 460;
  const anchorCenterX = aRect.left + aRect.width / 2;
  const pad = 12;
  const left = Math.round(Math.max(pad, Math.min(vw - panelW - pad, anchorCenterX - panelW / 2)));
  const top = Math.round(aRect.bottom + 5);
  const arrowX = Math.round(Math.max(24, Math.min(panelW - 24, anchorCenterX - left)));
  panel.style.left = `${left}px`;
  panel.style.top = `${top}px`;
  panel.style.setProperty?.('--cfan-arrow-x', `${arrowX}px`);
}

function renderContainerFanPanel(force = false) {
  const host = $('cfan-cards');
  const sub = $('cfan-count-sub');
  if (!host) return;
  const containerTabs = getContainerTabs();
  if (sub) sub.textContent = containerTabs.length
    ? `${containerTabs.length} 个容器标签 · 按 1-${Math.min(9, containerTabs.length)} 快速切换`
    : '没有容器标签';
  const renderKey = JSON.stringify([state.activeTabId, ...containerTabs.map((tab) => [tab.id, tab.containerId, tab.containerName, tab.url, resolveSystemSiteName(tab), tab.customLabel, tab.loggedInAccount, tab.autoRefreshMin])]);
  // 网页加载事件会反复刷新顶部标签；不要因此销毁正在操作的容器卡片或备注输入框。
  if (!force && (host.dataset.renderKey === renderKey || host.querySelector('.cfan-rename-input'))) return;
  const previousScrollTop = host.scrollTop;
  host.dataset.renderKey = renderKey;
  host.innerHTML = '';

  const n = containerTabs.length;
  const mid = (n - 1) / 2;
  const maxAngle = n <= 2 ? 3.5 : n <= 4 ? 7 : Math.min(13, n * 1.9);
  const stepAngle = n > 1 ? (maxAngle * 2) / (n - 1) : 0;
  host.classList.toggle('cfan-compact', n >= 5);

  containerTabs.forEach((tab, idx) => {
    const offset = idx - mid;
    const rot = offset * stepAngle;
    const arcY = Math.round(Math.abs(offset) * Math.abs(offset) * (n <= 3 ? 2 : 2.6));
    const card = document.createElement('div');
    card.className = `cfan-card ${tab.id === state.activeTabId ? 'active' : ''}`;
    card.dataset.tabId = tab.id;
    card.setAttribute('role', 'button');
    card.tabIndex = 0;
    card.style.setProperty('--fan-rot', `${rot.toFixed(1)}deg`);
    card.style.setProperty('--fan-y', `${arcY}px`);
    card.style.setProperty('--container-color', tab.containerColor || '#a855f7');

    const shortKey = idx < 9 ? `${idx + 1}` : '';
    const domain = extractDomainLabel(tab.url) || '';
    const sysName = resolveSystemSiteName(tab);
    const accountLabel = tab.customLabel || tab.loggedInAccount || '';
    const hasAccount = Boolean(accountLabel);
    const kindLabel = TAB_CONTAINERS[tab.containerId]?.name || tab.containerName || '容器';

    card.innerHTML = `
      <div class="cfan-card-bar"></div>
      <div class="cfan-card-head">
        <span class="cfan-card-badge" title="${escapeHtml(tab.containerName || kindLabel)}"><i class="cfan-dot"></i>${shortKey ? `#${shortKey} · ` : ''}${escapeHtml(kindLabel)}</span>
        <div class="cfan-card-ops">
          <button type="button" class="cfan-mini-btn" data-act="rename" title="备注区县/账号名">✎</button>
          <button type="button" class="cfan-mini-btn danger" data-act="close" title="关闭此容器标签">×</button>
        </div>
      </div>
      <div class="cfan-sys-name" title="${escapeHtml(sysName || '未打开系统')}">${escapeHtml(sysName || '未打开系统')}</div>
      <div class="cfan-account-pill ${hasAccount ? 'has-acc' : ''}" title="${escapeHtml(accountLabel || '登录或一键填充后自动显示账号')}">
        <svg viewBox="0 0 16 16" fill="none"><circle cx="8" cy="5.5" r="2.5" stroke="currentColor" stroke-width="1.4"/><path d="M3.4 13.2C4.1 10.9 5.8 9.8 8 9.8C10.2 9.8 11.9 10.9 12.6 13.2" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>
        <span class="cfan-card-name">${escapeHtml(accountLabel || '待登录账号')}</span>
      </div>
      <div class="cfan-card-foot">
        <span class="cfan-card-host" title="${escapeHtml(domain || '空白标签')}">${escapeHtml(domain || '空白页')}</span>
        ${tab.autoRefreshMin > 0 ? `<span class="tab-ar-indicator" title="此容器每 ${Number(tab.autoRefreshMin)} 分钟自动刷新">↻</span>` : ''}
        ${tab.id === state.activeTabId ? '<span class="cfan-active-pill">当前</span>' : ''}
      </div>
    `;

    card.addEventListener('click', () => {
      selectContainerTab(tab.id);
    });
    card.addEventListener('keydown', (e) => {
      if (e.target === card && (e.key === 'Enter' || e.key === ' ')) {
        e.preventDefault();
        selectContainerTab(tab.id);
      }
    });

    card.querySelector('[data-act="close"]').addEventListener('click', (e) => {
      e.stopPropagation();
      closeTab(tab.id);
    });

    card.querySelector('[data-act="rename"]').addEventListener('click', (e) => {
      e.stopPropagation();
      const nameEl = card.querySelector('.cfan-card-name');
      if (!nameEl || nameEl.querySelector('input')) return;
      const inp = document.createElement('input');
      inp.type = 'text';
      inp.className = 'cfan-rename-input';
      inp.value = tab.customLabel || '';
      inp.placeholder = '输入区县名（如 惠城区）';
      inp.maxLength = 16;
      nameEl.innerHTML = '';
      nameEl.appendChild(inp);
      inp.focus();
      inp.select();
      let committed = false;
      const finish = (save) => {
        if (committed) return;
        committed = true;
        if (save) {
          tab.customLabel = inp.value.trim();
          scheduleSaveSessionTabs();
        }
        renderTabs();
        renderContainerFanPanel(true);
      };
      inp.addEventListener('click', (ev) => ev.stopPropagation());
      inp.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter') { ev.preventDefault(); finish(true); }
        else if (ev.key === 'Escape') { ev.preventDefault(); finish(false); }
      });
      inp.addEventListener('blur', () => finish(true));
    });

    host.appendChild(card);
  });
  host.scrollTop = previousScrollTop;
}

function updateNavControls() {
  const tab = getActiveTab();
  const hasWebview = Boolean(tab && tab.webview && tab.url);

  if (document.activeElement !== els.addressInput) {
    els.addressInput.value = tab && tab.url ? tab.url : '';
  }

  if (hasWebview) {
    try {
      els.btnBack.disabled = !tab.webview.canGoBack();
      els.btnForward.disabled = !tab.webview.canGoForward();
    } catch {
      els.btnBack.disabled = true;
      els.btnForward.disabled = true;
    }
    els.btnReload.innerHTML = tab.isLoading
      ? '<svg viewBox="0 0 20 20" fill="none"><path d="M5.5 5.5L14.5 14.5M14.5 5.5L5.5 14.5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>'
      : '<svg viewBox="0 0 20 20" fill="none"><path d="M15.8 10A5.8 5.8 0 1 1 14.1 5.9M14.1 5.9V3.3M14.1 5.9H11.5" stroke="currentColor" stroke-width="1.55" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    const isHttps = tab.url.startsWith('https://');
    const isHttp = tab.url.startsWith('http://') && !/^http:\/\/(localhost|127\.0\.0\.1)/i.test(tab.url);
    let hostLower = '';
    try {
      hostLower = new URL(tab.url).hostname.toLowerCase();
    } catch {}
    const hasCertWarning = Boolean(isHttps && hostLower && state.certWarningHosts.has(hostLower));

    els.securityIcon.classList.toggle('secure', isHttps && !hasCertWarning);
    els.securityIcon.classList.toggle('warning', hasCertWarning);
    els.securityIcon.classList.toggle('insecure', isHttp);
    if (hasCertWarning) {
      els.securityIcon.dataset.tip = '证书风险';
      els.securityIcon.innerHTML =
        '<svg viewBox="0 0 16 16" fill="none"><path d="M8 2.2L14.2 13.2H1.8L8 2.2Z" stroke="currentColor" stroke-width="1.35" stroke-linejoin="round"/><path d="M8 6.2V9.2M8 11.2V11.5" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg><span>证书风险</span>';
    } else if (isHttps) {
      els.securityIcon.dataset.tip = 'HTTPS 安全';
      els.securityIcon.innerHTML =
        '<svg viewBox="0 0 16 16" fill="none"><rect x="3.5" y="7" width="9" height="6.5" rx="1.8" stroke="currentColor" stroke-width="1.35"/><path d="M5.5 7V5.2A2.5 2.5 0 0 1 10.5 5.2V7" stroke="currentColor" stroke-width="1.35" stroke-linecap="round"/></svg>';
    } else if (isHttp) {
      els.securityIcon.dataset.tip = 'HTTP 连接';
      els.securityIcon.innerHTML =
        '<svg viewBox="0 0 16 16" fill="none"><path d="M8 2.2L14.2 13.2H1.8L8 2.2Z" stroke="currentColor" stroke-width="1.35" stroke-linejoin="round"/><path d="M8 6.2V9.2M8 11.2V11.5" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg><span>不安全</span>';
    } else {
      els.securityIcon.dataset.tip = '内部页面';
      els.securityIcon.innerHTML =
        '<svg viewBox="0 0 16 16" fill="none"><circle cx="8" cy="8" r="5.5" stroke="currentColor" stroke-width="1.35"/><path d="M2.8 8H13.2" stroke="currentColor" stroke-width="1.2"/></svg>';
    }
  } else {
    els.btnBack.disabled = true;
    els.btnForward.disabled = true;
    els.btnReload.innerHTML = '<svg viewBox="0 0 20 20" fill="none"><path d="M15.8 10A5.8 5.8 0 1 1 14.1 5.9M14.1 5.9V3.3M14.1 5.9H11.5" stroke="currentColor" stroke-width="1.55" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    els.securityIcon.classList.remove('secure', 'insecure', 'warning');
    els.securityIcon.dataset.tip = '工作空间';
    els.securityIcon.innerHTML = '<svg viewBox="0 0 16 16" fill="none"><path d="M8 2L3.2 4V7.8C3.2 11 5.3 13.7 8 14.6C10.7 13.7 12.8 11 12.8 7.8V4L8 2Z" stroke="currentColor" stroke-width="1.35" stroke-linejoin="round"/></svg>';
  }

  // 更新缩放胶囊 & 自动刷新状态 & 护眼暗黑按钮状态
  const zoomPct = Math.round(((tab && tab.zoomFactor) || 1) * 100);
  els.btnZoomPill.textContent = `${zoomPct}%`;
  els.btnZoomPill.classList.toggle('zoomed', hasWebview && zoomPct !== 100);
  updateAutoRefreshUI();
  els.btnPageDark.classList.toggle('active', Boolean(tab && tab.darkReader));

  // 更新收藏星标状态、广告拦截盾牌与书签栏高亮（仅更新 class，避免每次导航重绘 DOM 与重拉 favicon）
  const isBookmarked = Boolean(tab && tab.url && state.bookmarks.some((b) => b.url === tab.url));
  els.btnBookmark.classList.toggle('bookmarked', isBookmarked);
  updateAdBlockUI();
  syncBookmarksActiveState();
}

// ==================== 密码库与智能填充 ====================
async function refreshVaultData() {
  const [accounts, aliases] = await Promise.all([
    api.listAccounts(state.searchQuery),
    api.getVaultSiteAliases ? api.getVaultSiteAliases() : Promise.resolve({})
  ]);
  state.accounts = accounts;
  state.vaultSiteAliases = aliases || {};
  state.allAccounts = state.searchQuery ? await api.listAccounts('') : state.accounts;
  els.vaultTotalBadge.textContent = String(state.allAccounts.length);
  if (els.railVaultBadge) els.railVaultBadge.textContent = String(state.allAccounts.length);
  updateOpsKpis();

  renderCategoryBar(state.allAccounts);
  await refreshCurrentSiteMatches();
  renderVaultList();
}

async function refreshCurrentSiteMatches() {
  const tab = getActiveTab();
  if (tab && tab.url) {
    state.matchedAccounts = await api.matchAccountsByUrl(tab.url);
  } else {
    state.matchedAccounts = [];
  }
  updateSiteVaultButton();
  renderSitePopover();
  renderVaultList();
}

function updateSiteVaultButton() {
  const tab = getActiveTab();
  const primaryMatches = state.matchedAccounts.filter((a) => a.matchType !== 'same-host');
  const count = primaryMatches.length;
  els.btnSiteVault.classList.toggle('has-matches', count > 0);
  els.btnSiteVault.classList.toggle('form-ready', count > 0 && Boolean(tab && tab.hasPasswordField));

  if (count > 0) {
    els.siteVaultLabel.textContent = `${count} 个账号`;
  } else {
    els.siteVaultLabel.textContent = tab && tab.url ? '保存账号' : '账号';
  }
}

async function fillAccountIntoActiveTab(account, autoSubmit = false) {
  const tab = getActiveTab();
  if (!tab || !tab.webview || !tab.url) {
    showToast('当前没有打开网页，已为你打开该网站', 'info');
    openAccountInNewTab(account);
    return;
  }
  if (tab.url.startsWith('http://') && !/^http:\/\/(localhost|127\.0\.0\.1)/i.test(tab.url)) {
    showToast('⚠️ 警告：当前为不安全的 HTTP 明文网站，请谨慎提交密码', 'error');
  }
  hideSitePopover();
  const wcId = tab.webview.getWebContentsId();
  const fill = async () => {
    const result = await api.fillAccount({ wcId, accountId: account.id, autoSubmit });
    if (result?.needUnlock) return openVaultLockModal('auto', fill);
    if (!result?.ok) return showToast(result?.message || '账号填充失败', 'error');
    if (account.username || account.notes || account.title) {
      tab.loggedInAccount = String(account.username || account.notes || account.title).trim();
      renderTabs();
    }
  };
  await fill();
}

async function copyAccountPasswordSafe(account) {
  const res = await api.copyAccountPassword(account.id, 30);
  if (res && res.needUnlock) {
    openVaultLockModal('auto', async () => {
      const r2 = await api.copyAccountPassword(account.id, 30);
      if (r2 && r2.ok) showToast('已复制密码（30 秒后自动清空剪贴板）', 'success');
    });
    return;
  }
  if (res && res.ok) {
    showToast('已复制密码（30 秒后自动清空剪贴板）', 'success');
  }
}

async function copyAccountTotpSafe(accountId) {
  const res = await api.copyTotp(accountId);
  if (res && res.needUnlock) {
    openVaultLockModal('auto', async () => {
      const r2 = await api.copyTotp(accountId);
      if (r2 && r2.ok) showToast(`已复制 2FA 动态码 ${r2.code}（剩余 ${r2.remainingSec}s）`, 'success');
    });
    return;
  }
  if (res && res.ok) {
    showToast(`已复制 2FA 动态码 ${res.code}（剩余 ${res.remainingSec}s）`, 'success');
  } else {
    showToast(res?.message || '获取 2FA 动态码失败', 'error');
  }
}

async function fillAccountTotpSafe(accountId) {
  const tab = getActiveTab();
  if (!tab || !tab.webview || !tab.url) {
    await copyAccountTotpSafe(accountId);
    return;
  }
  const wcId = tab.webview.getWebContentsId();
  const res = await api.fillTotp({ wcId, accountId });
  if (res && res.needUnlock) {
    openVaultLockModal('auto', async () => {
      const result = await api.fillTotp({ wcId, accountId });
      if (!result?.ok) showToast(result?.message || '2FA 填充失败', 'error');
    });
    return;
  }
  if (res && !res.ok) {
    showToast(res.message || '2FA 填充失败', 'error');
  }
}

function isTotpOnlyAccount(acc) {
  if (!(acc.hasTotp || acc.totpSecret) || acc.hasPassword || acc.password) return false;
  // Authenticator imports keep the label (often an email) as username.
  return !String(acc.username || '').trim() || (!acc.url && !acc.domain) ||
    String(acc.category || '').trim().toUpperCase() === '2FA' || acc.notes === '从 2FA 验证器导入';
}

function totpCardTitle(acc, fallback) {
  if (!isTotpOnlyAccount(acc)) return fallback;
  const name = String(acc.title || acc.domain || '').trim();
  const label = String(acc.username || '').trim();
  return name && label && name !== label ? name + ' · ' + label : name || label || fallback;
}

function createTotpRowElement(acc, allowFill = true) {
  const row = document.createElement('div');
  row.className = 'totp-row';
  row.dataset.totpAccountId = acc.id;
  row.innerHTML = `
    <div class="totp-code-wrap">
      <span class="totp-code">••• •••</span>
      <span class="totp-timer">--s</span>
    </div>
    <div class="totp-acts">
      ${allowFill ? '<button class="mini-btn primary" data-act="fill-totp">填 2FA</button>' : ''}
      <button class="mini-btn" data-act="copy-totp">复制 2FA</button>
    </div>
  `;
  if (isTotpOnlyAccount(acc)) {
    const code = row.querySelector('.totp-code');
    code.title = '点击复制验证码';
    code.addEventListener('click', () => copyAccountTotpSafe(acc.id));
    row.querySelector('[data-act="copy-totp"]').textContent = '复制';
    const fill = row.querySelector('[data-act="fill-totp"]');
    if (fill) fill.textContent = '填入';
  }
  const fillBtn = row.querySelector('[data-act="fill-totp"]');
  if (fillBtn) fillBtn.addEventListener('click', () => fillAccountTotpSafe(acc.id));
  row.querySelector('[data-act="copy-totp"]').addEventListener('click', () => copyAccountTotpSafe(acc.id));
  return row;
}

async function refreshVisibleTotpBadges() {
  const rows = document.querySelectorAll('.totp-row[data-totp-account-id]');
  if (!rows.length) return;
  if (!isVaultUnlocked()) {
    rows.forEach((row) => {
      const codeEl = row.querySelector('.totp-code');
      const timerEl = row.querySelector('.totp-timer');
      if (codeEl) codeEl.textContent = '🔒 已锁定';
      if (timerEl) {
        timerEl.textContent = '解锁查看';
        timerEl.classList.remove('urgent');
      }
    });
    return;
  }
  for (const row of rows) {
    if (row.offsetParent === null) continue;
    const accId = row.dataset.totpAccountId;
    const res = await api.getTotp(accId).catch(() => null);
    if (res && res.ok) {
      const codeEl = row.querySelector('.totp-code');
      const timerEl = row.querySelector('.totp-timer');
      if (codeEl) codeEl.textContent = `${res.code.slice(0, 3)} ${res.code.slice(3)}`;
      if (timerEl) {
        timerEl.textContent = `${res.remainingSec}s`;
        timerEl.classList.toggle('urgent', res.remainingSec <= 5);
      }
    }
  }
}

function openAccountInNewTab(account) {
  if (!account || !account.url) return;
  createTab(account.url, { autoFillAccount: account });
  showToast(`正在打开 ${account.title}，加载后将自动尝试填充`, 'info');
}

function renderSitePopover() {
  const tab = getActiveTab();
  const siteId = tab && tab.url ? parseSiteIdentityClient(tab.url) : null;
  const domain = (siteId && siteId.siteKey) || (tab && tab.url ? extractDomainLabel(tab.url) : '未打开网页');
  els.popoverDomain.textContent = domain || '新标签页';

  if (!tab || !tab.url) {
    if (els.popoverSearchBar) els.popoverSearchBar.classList.add('hidden');
    els.popoverList.innerHTML = '<div class="empty-state">请先打开一个网页，即可查看并一键填充该站点的账号密码。</div>';
    return;
  }

  const allPrimaryList = state.matchedAccounts.filter((a) => a.matchType !== 'same-host');
  const allOtherPortList = state.matchedAccounts.filter((a) => a.matchType === 'same-host');
  const totalCount = allPrimaryList.length + allOtherPortList.length;

  if (totalCount === 0) {
    if (els.popoverSearchBar) els.popoverSearchBar.classList.add('hidden');
    els.popoverList.innerHTML = `
      <div class="empty-state">
        暂未保存 <strong>${escapeHtml(domain)}</strong> 的账号。<br/>
        登录网页时会自动提示保存，或点击右上角“+ 添加”。
      </div>
    `;
    return;
  }

  const rawQuery = String(state.sitePopoverQuery || '').trim();
  const tokens = rawQuery ? rawQuery.toLowerCase().split(/\s+/).filter(Boolean) : [];
  const matchesQuery = (acc) => {
    if (tokens.length === 0) return true;
    const haystack = [
      acc.username,
      acc.title,
      acc.notes,
      acc.siteKey,
      acc.domain,
      acc.url,
      acc.category
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();
    return tokens.every((tk) => haystack.includes(tk));
  };

  const primaryList = allPrimaryList.filter(matchesQuery);
  const otherPortList = allOtherPortList.filter(matchesQuery);
  const matchedTotal = primaryList.length + otherPortList.length;

  if (els.popoverSearchBar) {
    els.popoverSearchBar.classList.remove('hidden');
    if (els.popoverSearchInput && els.popoverSearchInput.value !== (state.sitePopoverQuery || '')) {
      els.popoverSearchInput.value = state.sitePopoverQuery || '';
    }
    if (els.btnPopoverSearchClear) {
      els.btnPopoverSearchClear.classList.toggle('hidden', !rawQuery);
    }
    if (els.popoverSearchCount) {
      els.popoverSearchCount.textContent = rawQuery ? `${matchedTotal}/${totalCount}` : `${totalCount}条`;
    }
  }

  els.popoverList.innerHTML = '';

  if (rawQuery && matchedTotal === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty-state compact';
    empty.innerHTML = `未找到包含「<strong>${escapeHtml(rawQuery)}</strong>」的账号`;
    const resetBtn = document.createElement('button');
    resetBtn.type = 'button';
    resetBtn.className = 'btn-ghost-sm';
    resetBtn.style.marginTop = '8px';
    resetBtn.textContent = '清空搜索';
    resetBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      state.sitePopoverQuery = '';
      if (els.popoverSearchInput) {
        els.popoverSearchInput.value = '';
        els.popoverSearchInput.focus();
      }
      renderSitePopover();
    });
    empty.appendChild(document.createElement('br'));
    empty.appendChild(resetBtn);
    els.popoverList.appendChild(empty);
    return;
  }

  const buildPopoverCard = (acc, isOtherPort = false) => {
    const accId = parseSiteIdentityClient(acc.url || acc.domain, acc.matchScope);
    const accSiteKey = String(acc.siteKey || accId.siteKey || acc.domain || extractDomainLabel(acc.url) || '').trim().toLowerCase();
    const accSiteAlias =
      (state.vaultSiteAliases && (state.vaultSiteAliases[accSiteKey] || state.vaultSiteAliases[accId.host])) || '';
    const initial = getInitialChar(acc.title, acc.url || acc.domain, acc.notes || accSiteAlias);
    const displayTitle = totpCardTitle(acc, acc.title || accSiteKey || acc.domain || '未命名账号');
    const displayUser = acc.username || '（无用户名）';
    const matchBadge =
      acc.matchType === 'exact'
        ? '精准匹配'
        : acc.matchType === 'origin'
        ? '同端口'
        : acc.matchType === 'same-host'
        ? (accId.port ? `:${accId.port}` : '其他端口')
        : '同主域';
    const card = document.createElement('div');
    card.className = `account-card matched-site popover-acc-card ${isOtherPort ? 'is-other-port' : ''}`;
    card.draggable = !isOtherPort;
    card.dataset.accId = acc.id;
    const codeOnly = isTotpOnlyAccount(acc);
    if (codeOnly) card.classList.add('totp-only');
    card.innerHTML = `
      <div class="acc-head-row">
        ${acc.matchType === 'same-host' ? '' : '<span class="acc-drag-handle" title="拖动调整显示顺序">⋮⋮</span>'}
        <div class="acc-avatar matched">${escapeHtml(initial)}</div>
        <div class="acc-head-info">
          <div class="acc-primary-line">
            <span class="acc-user-main" title="${escapeHtml(displayTitle)}">${escapeHtml(displayTitle)}</span>
            <span class="acc-match-dot ${acc.matchType === 'same-host' ? 'is-muted' : ''}">${acc.matchType === 'exact' ? '精准匹配' : acc.matchType === 'origin' ? '同端口' : acc.matchType === 'same-host' ? '其他端口' : '同主域'}</span>
          </div>
          ${acc.notes ? `<div class="acc-sub-line" title="${escapeHtml(acc.notes)}">${escapeHtml(acc.notes)}</div>` : acc.matchType === 'same-host' && acc.siteKey ? `<div class="acc-sub-line" title="${escapeHtml(acc.siteKey)}">${escapeHtml(acc.siteKey)}</div>` : ''}
        </div>
      </div>
      ${codeOnly ? '' : `<div class="pop-cred-rows">
        <div class="pop-cred-row">
          <span class="pop-cred-label">账号</span>
          <code class="pop-cred-val pop-user-val" title="点击复制账号">${escapeHtml(displayUser)}</code>
          <button type="button" class="pop-cred-icon-btn" data-act="copy-user" title="复制账号">
            <svg viewBox="0 0 16 16" fill="none"><rect x="5.2" y="5.2" width="7.6" height="8.2" rx="1.6" stroke="currentColor" stroke-width="1.3"/><path d="M3.2 10.5V4.2C3.2 3.3 3.9 2.6 4.8 2.6H10" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>
          </button>
        </div>
        <div class="pop-cred-row">
          <span class="pop-cred-label">密码</span>
          <code class="pop-cred-val pop-pass-val" data-revealed="0">••••••••</code>
          <button type="button" class="pop-cred-icon-btn" data-act="toggle-pass" title="查看明文密码">
            <svg viewBox="0 0 16 16" fill="none"><path d="M1.8 8C3.2 5.2 5.4 3.8 8 3.8C10.6 3.8 12.8 5.2 14.2 8C12.8 10.8 10.6 12.2 8 12.2C5.4 12.2 3.2 10.8 1.8 8Z" stroke="currentColor" stroke-width="1.3"/><circle cx="8" cy="8" r="2" stroke="currentColor" stroke-width="1.3"/></svg>
          </button>
          <button type="button" class="pop-cred-icon-btn" data-act="copy-pass" title="复制密码（30秒后清空）">
            <svg viewBox="0 0 16 16" fill="none"><rect x="5.2" y="5.2" width="7.6" height="8.2" rx="1.6" stroke="currentColor" stroke-width="1.3"/><path d="M3.2 10.5V4.2C3.2 3.3 3.9 2.6 4.8 2.6H10" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>
          </button>
        </div>
      </div>
      <div class="acc-card-actions single-row">
        ${
          acc.matchType === 'same-host'
            ? '<button class="mini-btn subtle grow" data-act="open-port">打开该端口站点</button>'
            : '<button class="mini-btn primary grow" data-act="fill">一键填充</button><button class="mini-btn subtle" data-act="fill-submit">填充登录</button>'
        }
      </div>`}
    `;

    if (!codeOnly) {
      const copyUser = async () => {
        if (!acc.username) return;
        await api.copyText(acc.username);
        showToast('已复制账号', 'success');
      };
      card.querySelector('.pop-user-val').addEventListener('click', copyUser);
      card.querySelector('[data-act="copy-user"]').addEventListener('click', copyUser);
      card.querySelector('[data-act="copy-pass"]').addEventListener('click', () => copyAccountPasswordSafe(acc));
      if (isOtherPort) {
        card.querySelector('[data-act="open-port"]')?.addEventListener('click', () => {
          hideSitePopover();
          openAccountInNewTab(acc);
        });
      } else {
        card.querySelector('[data-act="fill"]').addEventListener('click', () => fillAccountIntoActiveTab(acc, false));
        card.querySelector('[data-act="fill-submit"]').addEventListener('click', () => fillAccountIntoActiveTab(acc, true));
      }

      const passValEl = card.querySelector('.pop-pass-val');
      const eyeBtn = card.querySelector('[data-act="toggle-pass"]');
      let hideTimer = null;
      const hidePass = () => {
        if (hideTimer) {
          clearTimeout(hideTimer);
          hideTimer = null;
        }
        passValEl.textContent = '••••••••';
        passValEl.dataset.revealed = '0';
        passValEl.classList.remove('revealed');
        eyeBtn.title = '查看明文密码';
      };
      const revealPass = async () => {
        const res = await api.revealAccountPassword(acc.id);
        if (res && res.needUnlock) {
          openVaultLockModal('auto', () => {
            revealPass();
          });
          return;
        }
        if (!res || !res.ok) {
          showToast('无法读取该密码', 'error');
          return;
        }
        passValEl.textContent = res.password || '（空密码）';
        passValEl.dataset.revealed = '1';
        passValEl.classList.add('revealed');
        eyeBtn.title = '隐藏密码';
        if (hideTimer) clearTimeout(hideTimer);
        hideTimer = setTimeout(hidePass, 10000);
      };
      eyeBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (passValEl.dataset.revealed === '1') {
          hidePass();
        } else {
          revealPass();
        }
      });
      passValEl.addEventListener('click', () => {
        if (passValEl.dataset.revealed === '1') {
          copyAccountPasswordSafe(acc);
        }
      });
    }

    if (acc.hasTotp || acc.totpSecret) {
      card.appendChild(createTotpRowElement(acc, true));
    }

    if (!isOtherPort) {
      card.addEventListener('dragstart', (e) => {
        state.draggingAccountId = acc.id;
        card.classList.add('dragging');
        if (e.dataTransfer) {
          e.dataTransfer.effectAllowed = 'move';
          e.dataTransfer.setData('text/plain', acc.id);
        }
      });
      card.addEventListener('dragend', () => {
        state.draggingAccountId = '';
        card.classList.remove('dragging');
        els.popoverList.querySelectorAll('.drag-over').forEach((el) => el.classList.remove('drag-over'));
      });
      card.addEventListener('dragover', (e) => {
        if (!state.draggingAccountId || state.draggingAccountId === acc.id) return;
        e.preventDefault();
        card.classList.add('drag-over');
      });
      card.addEventListener('dragleave', () => card.classList.remove('drag-over'));
      card.addEventListener('drop', async (e) => {
        e.preventDefault();
        card.classList.remove('drag-over');
        const srcId = state.draggingAccountId;
        state.draggingAccountId = '';
        if (!srcId || srcId === acc.id) return;
        const res = await api.reorderAccount(srcId, acc.id);
        if (res && res.needUnlock) {
          openVaultLockModal('auto', async () => {
            await api.reorderAccount(srcId, acc.id);
            await refreshVaultData();
            renderSitePopover();
          });
          return;
        }
        await refreshVaultData();
        renderSitePopover();
        showToast('已更新该站点账号顺序', 'success');
      });
    }

    return card;
  };

  if (primaryList.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty-state compact';
    empty.innerHTML = `暂未保存 <strong>${escapeHtml(domain)}</strong> 的专属账号`;
    els.popoverList.appendChild(empty);
  } else {
    for (const acc of primaryList) {
      els.popoverList.appendChild(buildPopoverCard(acc, false));
    }
  }

  if (otherPortList.length > 0) {
    const foldWrap = document.createElement('div');
    foldWrap.className = 'pop-other-ports-wrap';
    const autoExpand = Boolean(rawQuery);
    const toggleBtn = document.createElement('button');
    toggleBtn.type = 'button';
    toggleBtn.className = 'pop-other-ports-toggle';
    toggleBtn.textContent = `${autoExpand ? '▾' : '▸'} 同 IP 其他端口还有 ${otherPortList.length} 个账号`;
    const body = document.createElement('div');
    body.className = `pop-other-ports-body ${autoExpand ? '' : 'hidden'}`;
    for (const acc of otherPortList) {
      body.appendChild(buildPopoverCard(acc, true));
    }
    toggleBtn.addEventListener('click', () => {
      const opening = body.classList.contains('hidden');
      body.classList.toggle('hidden', !opening);
      toggleBtn.textContent = `${opening ? '▾' : '▸'} 同 IP 其他端口还有 ${otherPortList.length} 个账号`;
    });
    foldWrap.appendChild(toggleBtn);
    foldWrap.appendChild(body);
    els.popoverList.appendChild(foldWrap);
  }

  refreshVisibleTotpBadges();
}

function renderCategoryBar(allAccounts) {
  const categories = ['全部', ...new Set(allAccounts.map((a) => a.category || '默认'))];
  if (!categories.includes(state.activeCategory)) {
    state.activeCategory = '全部';
  }
  els.vaultCategoryBar.innerHTML = '';
  for (const cat of categories) {
    const btn = document.createElement('button');
    btn.className = `cat-pill ${cat === state.activeCategory ? 'active' : ''}`;
    btn.textContent = cat;
    btn.addEventListener('click', () => {
      state.activeCategory = cat;
      renderCategoryBar(allAccounts);
      renderVaultList();
    });
    els.vaultCategoryBar.appendChild(btn);
  }
}

function renderVaultList() {
  // 密码库抽屉处于收起状态时延迟构建大量卡片 DOM，打开抽屉时按需即时渲染，大幅加速冷启动
  if (els.vaultDrawer && !els.vaultDrawer.classList.contains('open')) {
    state.vaultListDirty = true;
    return;
  }
  state.vaultListDirty = false;
  const matchedIds = new Set(state.matchedAccounts.filter((a) => a.matchType !== 'same-host').map((a) => a.id));
  let filtered = state.accounts;
  if (state.activeCategory !== '全部') {
    filtered = filtered.filter((a) => (a.category || '默认') === state.activeCategory);
  }

  if (filtered.length === 0) {
    els.vaultList.innerHTML = `
      <div class="empty-state">
        暂无保存的账号。<br/>
        点击上方“+ 新增”手动录入，或在任意网站登录时自动保存。
      </div>
    `;
    return;
  }

  // 按精细站点（主机 + 端口 + 应用后缀）自动分组，每组内严格遵守后端排序（手动拖拽 sortOrder 优先）
  const siteGroupsMap = new Map();
  for (const acc of filtered) {
    const accId = parseSiteIdentityClient(acc.url || acc.domain, acc.matchScope);
    const rawSite = String(accId.siteKey || acc.domain || extractDomainLabel(acc.url) || '').trim().toLowerCase();
    const siteKey = rawSite || '未归类站点';
    if (!siteGroupsMap.has(siteKey)) {
      siteGroupsMap.set(siteKey, {
        siteKey,
        displayHost: rawSite || '未归类站点',
        hasMatched: false,
        latestTs: 0,
        items: []
      });
    }
    const grp = siteGroupsMap.get(siteKey);
    if (matchedIds.has(acc.id)) grp.hasMatched = true;
    const ts = acc.lastUsedAt || acc.updatedAt || 0;
    if (ts > grp.latestTs) grp.latestTs = ts;
    grp.items.push(acc);
  }

  const siteGroups = [...siteGroupsMap.values()].sort((a, b) => {
    if (a.hasMatched !== b.hasMatched) return a.hasMatched ? -1 : 1;
    return b.latestTs - a.latestTs;
  });

  if (!state.vaultExpandedSites) state.vaultExpandedSites = new Set();
  if (!state.vaultSelectedIds) state.vaultSelectedIds = new Set();
  const isSearching = Boolean(els.vaultSearch && els.vaultSearch.value.trim());
  const inBatch = Boolean(state.vaultBatchMode);
  const visibleIds = new Set(filtered.map((a) => a.id));
  // 清理已不在当前可见列表里的残留勾选
  for (const id of [...state.vaultSelectedIds]) {
    if (!visibleIds.has(id)) state.vaultSelectedIds.delete(id);
  }

  els.vaultList.innerHTML = '';

  // 顶部紧凑统计与一键展开/收起 + 批量管理栏
  const allOpen = siteGroups.length > 0 && siteGroups.every((g) => state.vaultExpandedSites.has(g.siteKey));
  const toolbar = document.createElement('div');
  toolbar.className = 'vault-group-toolbar';
  toolbar.innerHTML = `
    <span class="vault-group-summary"><strong>${siteGroups.length}</strong> 个站点 · <strong>${filtered.length}</strong> 个账号</span>
    <div class="vault-group-toolbar-acts">
      <button type="button" class="vault-group-toggle-all" data-act="toggle-all">${allOpen ? '全部收起' : '全部展开'}</button>
      <button type="button" class="vault-group-toggle-all ${inBatch ? 'active' : ''}" data-act="toggle-batch">${inBatch ? '完成' : '批量管理'}</button>
    </div>
  `;
  toolbar.querySelector('[data-act="toggle-all"]').addEventListener('click', () => {
    if (allOpen) {
      state.vaultExpandedSites.clear();
    } else {
      siteGroups.forEach((g) => state.vaultExpandedSites.add(g.siteKey));
    }
    renderVaultList();
  });
  toolbar.querySelector('[data-act="toggle-batch"]').addEventListener('click', () => {
    state.vaultBatchMode = !state.vaultBatchMode;
    if (!state.vaultBatchMode) state.vaultSelectedIds.clear();
    renderVaultList();
  });
  els.vaultList.appendChild(toolbar);

  // 批量模式悬浮操作条
  if (inBatch) {
    const selCount = state.vaultSelectedIds.size;
    const allSelected = filtered.length > 0 && selCount === filtered.length;
    const batchBar = document.createElement('div');
    batchBar.className = 'vault-batch-bar';
    batchBar.innerHTML = `
      <span class="vbb-count">已选 <strong>${selCount}</strong> 项</span>
      <div class="vbb-acts">
        <button type="button" class="vault-group-toggle-all" data-act="sel-all">${allSelected ? '取消全选' : '全选当前'}</button>
        <button type="button" class="vbb-del-btn" data-act="del-sel" ${selCount === 0 ? 'disabled' : ''}>删除选中${selCount > 0 ? ` (${selCount})` : ''}</button>
      </div>
    `;
    batchBar.querySelector('[data-act="sel-all"]').addEventListener('click', () => {
      if (allSelected) {
        state.vaultSelectedIds.clear();
      } else {
        filtered.forEach((a) => state.vaultSelectedIds.add(a.id));
      }
      renderVaultList();
    });
    batchBar.querySelector('[data-act="del-sel"]').addEventListener('click', async () => {
      const ids = [...state.vaultSelectedIds];
      if (ids.length === 0) return;
      const ok = await showConfirm(
        `确定要永久删除选中的 ${ids.length} 个账号密码吗？此操作无法撤销。`,
        '批量删除账号确认'
      );
      if (!ok) return;
      const execDel = async () => {
        const res = await api.deleteAccountsBatch(ids);
        if (res && res.needUnlock) {
          openVaultLockModal('auto', () => execDel());
          return;
        }
        state.vaultSelectedIds.clear();
        state.vaultBatchMode = false;
        await refreshVaultData();
        showToast(`已批量删除 ${(res && res.removed) || ids.length} 个账号`, 'success');
      };
      await execDel();
    });
    els.vaultList.appendChild(batchBar);
  }

  const eyeOpenSvg =
    '<svg viewBox="0 0 16 16" fill="none"><path d="M1.8 8C3.2 5.2 5.4 3.8 8 3.8C10.6 3.8 12.8 5.2 14.2 8C12.8 10.8 10.6 12.2 8 12.2C5.4 12.2 3.2 10.8 1.8 8Z" stroke="currentColor" stroke-width="1.3"/><circle cx="8" cy="8" r="2" stroke="currentColor" stroke-width="1.3"/></svg>';
  const eyeOffSvg =
    '<svg viewBox="0 0 16 16" fill="none"><path d="M2.2 2.2L13.8 13.8M6.5 6.6A2 2 0 0 0 9.4 9.5M4.2 4.6C2.9 5.5 2.1 6.7 1.8 8C3.2 10.8 5.4 12.2 8 12.2C9.2 12.2 10.3 11.9 11.3 11.3M6.8 3.9C7.2 3.8 7.6 3.8 8 3.8C10.6 3.8 12.8 5.2 14.2 8C13.8 8.8 13.3 9.5 12.7 10.1" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>';

  for (let gIdx = 0; gIdx < siteGroups.length; gIdx++) {
    const grp = siteGroups[gIdx];
    const shouldExpand =
      isSearching ||
      grp.hasMatched ||
      state.vaultExpandedSites.has(grp.siteKey) ||
      (siteGroups.length <= 3 && gIdx === 0);

    const grpIds = grp.items.map((x) => x.id);
    const grpSelCount = grpIds.filter((id) => state.vaultSelectedIds.has(id)).length;
    const grpAllSel = grpIds.length > 0 && grpSelCount === grpIds.length;
    const grpSomeSel = grpSelCount > 0 && grpSelCount < grpIds.length;

    const groupWrap = document.createElement('div');
    groupWrap.className = `vault-site-group ${shouldExpand ? 'open' : ''} ${grp.hasMatched ? 'is-current-site' : ''} ${inBatch && grpAllSel ? 'batch-selected' : ''}`;

    const groupHeader = document.createElement('div');
    groupHeader.className = 'vault-site-group-header';
    const siteAlias = (state.vaultSiteAliases && state.vaultSiteAliases[grp.siteKey]) || '';
    const sampleTitle = grp.items.find((x) => x.title && x.title !== grp.displayHost)?.title || '';
    const sampleNote = grp.items.find((x) => x.notes && String(x.notes).trim())?.notes || '';
    const primaryLabel = siteAlias || sampleTitle || grp.displayHost;
    const showSubHost = Boolean(primaryLabel !== grp.displayHost);
    const grpInitial = getInitialChar(primaryLabel, grp.displayHost, siteAlias || sampleNote);
    groupHeader.innerHTML = `
      ${inBatch ? `<input type="checkbox" class="vault-batch-chk vsg-chk" ${grpAllSel ? 'checked' : ''} title="全选/取消该站点下全部账号" />` : ''}
      <span class="vsg-avatar">${escapeHtml(grpInitial)}</span>
      <span class="vsg-meta">
        <span class="vsg-host" title="${escapeHtml(primaryLabel)}">${escapeHtml(primaryLabel)}</span>
        ${showSubHost ? `<span class="vsg-sub" title="${escapeHtml(grp.displayHost)}">${escapeHtml(grp.displayHost)}</span>` : ''}
      </span>
      ${inBatch ? '' : `<button type="button" class="vsg-edit-btn" title="设置/修改网站分组备注"><svg viewBox="0 0 16 16" fill="none"><path d="M11.2 2.8L13.2 4.8L5.6 12.4L3 13L3.6 10.4L11.2 2.8Z" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/></svg></button>`}
      ${grp.hasMatched ? '<span class="acc-match-dot">当前</span>' : ''}
      <span class="vsg-count">${grp.items.length}</span>
      <svg class="vsg-chevron" viewBox="0 0 16 16" fill="none"><path d="M4.5 6.2L8 9.8L11.5 6.2" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>
    `;
    const editAliasBtn = groupHeader.querySelector('.vsg-edit-btn');
    if (editAliasBtn) {
      editAliasBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const metaSpan = groupHeader.querySelector('.vsg-meta');
        if (!metaSpan || metaSpan.querySelector('.vsg-alias-input')) return;
        const input = document.createElement('input');
        input.type = 'text';
        input.className = 'vsg-alias-input';
        input.value = siteAlias;
        input.placeholder = `为 ${grp.displayHost} 设置备注名...`;
        input.maxLength = 40;
        metaSpan.innerHTML = '';
        metaSpan.appendChild(input);
        input.focus();
        input.select();

        let done = false;
        const commit = async (save) => {
          if (done) return;
          done = true;
          if (!save) {
            renderVaultList();
            return;
          }
          const nextAlias = input.value.trim();
          const saveNow = async () => {
            const res = await api.setVaultSiteAlias(grp.siteKey, nextAlias);
            if (res && res.needUnlock) {
              openVaultLockModal('auto', () => saveNow());
              return;
            }
            state.vaultSiteAliases = (res && res.aliases) || state.vaultSiteAliases;
            renderVaultList();
            renderSitePopover();
            showToast(nextAlias ? `已备注为「${nextAlias}」` : '已清除网站分组备注', 'success');
          };
          await saveNow();
        };
        input.addEventListener('click', (ev) => ev.stopPropagation());
        input.addEventListener('keydown', (ev) => {
          if (ev.key === 'Enter') {
            ev.preventDefault();
            commit(true);
          } else if (ev.key === 'Escape') {
            ev.preventDefault();
            commit(false);
          }
        });
        input.addEventListener('blur', () => commit(true));
      });
    }
    const grpChk = groupHeader.querySelector('.vsg-chk');
    if (grpChk) {
      grpChk.indeterminate = grpSomeSel;
      grpChk.addEventListener('click', (e) => e.stopPropagation());
      grpChk.addEventListener('change', () => {
        if (grpChk.checked) {
          grpIds.forEach((id) => state.vaultSelectedIds.add(id));
        } else {
          grpIds.forEach((id) => state.vaultSelectedIds.delete(id));
        }
        renderVaultList();
      });
    }
    groupHeader.addEventListener('click', () => {
      const nextOpen = !groupWrap.classList.contains('open');
      groupWrap.classList.toggle('open', nextOpen);
      if (nextOpen) state.vaultExpandedSites.add(grp.siteKey);
      else state.vaultExpandedSites.delete(grp.siteKey);
    });

    const groupBody = document.createElement('div');
    groupBody.className = 'vault-site-group-body';

    for (const acc of grp.items) {
      const isMatched = matchedIds.has(acc.id);
      const isSelected = inBatch && state.vaultSelectedIds.has(acc.id);
      const initial = getInitialChar(acc.title, acc.url || acc.domain, acc.notes || siteAlias);
      const displayPrimary = totpCardTitle(acc, acc.username || acc.title || acc.domain || '未命名账号');
      const domainShort = acc.domain || extractDomainLabel(acc.url) || '';
      const displaySub =
        acc.username && acc.title && acc.title !== acc.username
          ? acc.title
          : domainShort || acc.category || '默认';

      const card = document.createElement('div');
      card.className = `account-card ${isMatched ? 'matched-site' : ''} ${inBatch ? 'batch-card' : ''} ${isSelected ? 'batch-selected' : ''}`;
      card.draggable = !inBatch;
      card.dataset.accId = acc.id;
      card.dataset.siteKey = grp.siteKey;
      const codeOnly = isTotpOnlyAccount(acc);
      if (codeOnly) card.classList.add('totp-only');
      card.innerHTML = `
        <div class="acc-head-row">
          ${inBatch ? `<input type="checkbox" class="vault-batch-chk acc-chk" ${isSelected ? 'checked' : ''} />` : '<span class="acc-drag-handle" title="拖动调整组内顺序（同步到顶部弹窗）">⋮⋮</span>'}
          <div class="acc-avatar ${isMatched ? 'matched' : ''}">${escapeHtml(initial)}</div>
          <div class="acc-head-info">
            <div class="acc-primary-line">
              <span class="acc-user-main" title="${codeOnly ? escapeHtml(displayPrimary) : '点击复制账号'}">${escapeHtml(displayPrimary)}</span>
              ${isMatched ? '<span class="acc-match-dot">当前站点</span>' : `<span class="acc-cat-tag">${escapeHtml(acc.category || '默认')}</span>`}
            </div>
            <div class="acc-sub-line" title="${escapeHtml(acc.url || acc.domain || '')}">${escapeHtml(displaySub)}${acc.notes ? ` · ${escapeHtml(acc.notes)}` : ''}</div>
          </div>
          ${inBatch ? '' : `<div class="acc-head-ops">
            <button class="acc-op-btn" type="button" data-act="edit" title="编辑账号">
              <svg viewBox="0 0 16 16" fill="none"><path d="M11.2 2.8L13.2 4.8L5.6 12.4L3 13L3.6 10.4L11.2 2.8Z" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/></svg>
            </button>
            <button class="acc-op-btn danger" type="button" data-act="delete" title="删除账号">
              <svg viewBox="0 0 16 16" fill="none"><path d="M3.5 4.5H12.5M6 4.5V3.2C6 2.8 6.3 2.5 6.7 2.5H9.3C9.7 2.5 10 2.8 10 3.2V4.5M4.8 4.5L5.3 12.6C5.3 13.1 5.7 13.5 6.2 13.5H9.8C10.3 13.5 10.7 13.1 10.7 12.6L11.2 4.5" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round"/></svg>
            </button>
          </div>`}
        </div>
        ${inBatch || codeOnly ? '' : `<div class="acc-pw-row">
          <span class="acc-pw-text" data-pw-mask="1">••••••••••••</span>
          <div class="acc-pw-btns">
            <button class="acc-pw-eye" type="button" data-act="toggle-pw" title="查看/隐藏明文密码">${eyeOpenSvg}</button>
            <button class="acc-pw-eye" type="button" data-act="copy-pass" title="复制密码（30秒后清空）">
              <svg viewBox="0 0 16 16" fill="none"><rect x="5.2" y="5.2" width="7.6" height="8.2" rx="1.6" stroke="currentColor" stroke-width="1.3"/><path d="M3.2 10.5V4.2C3.2 3.3 3.9 2.6 4.8 2.6H10" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>
            </button>
          </div>
        </div>
        <div class="acc-card-actions single-row">
          ${
            isMatched
              ? '<button class="mini-btn primary grow" data-act="fill">一键填充</button><button class="mini-btn subtle" data-act="fill-submit">填充登录</button><button class="mini-btn subtle" data-act="copy-user">复制账号</button>'
              : '<button class="mini-btn primary grow" data-act="open">打开网站</button><button class="mini-btn subtle" data-act="copy-user">复制账号</button><button class="mini-btn subtle" data-act="copy-pass-btn">复制密码</button>'
          }
        </div>`}
      `;

      if (inBatch) {
        const toggleCardSel = () => {
          if (state.vaultSelectedIds.has(acc.id)) state.vaultSelectedIds.delete(acc.id);
          else state.vaultSelectedIds.add(acc.id);
          renderVaultList();
        };
        card.addEventListener('click', toggleCardSel);
        const accChk = card.querySelector('.acc-chk');
        if (accChk) {
          accChk.addEventListener('click', (e) => {
            e.stopPropagation();
            toggleCardSel();
          });
        }
        groupBody.appendChild(card);
        continue;
      }

      // 组内拖拽排序（自动同步顶部「当前网站账号」弹窗展示顺序）
      card.addEventListener('dragstart', (e) => {
        state.draggingAccountId = acc.id;
        state.draggingAccountSite = grp.siteKey;
        card.classList.add('dragging');
        if (e.dataTransfer) {
          e.dataTransfer.effectAllowed = 'move';
          e.dataTransfer.setData('text/plain', acc.id);
        }
      });
      card.addEventListener('dragend', () => {
        state.draggingAccountId = '';
        state.draggingAccountSite = '';
        card.classList.remove('dragging');
        els.vaultList.querySelectorAll('.drag-over').forEach((el) => el.classList.remove('drag-over'));
      });
      card.addEventListener('dragover', (e) => {
        if (!state.draggingAccountId || state.draggingAccountId === acc.id) return;
        if (state.draggingAccountSite !== grp.siteKey) return;
        e.preventDefault();
        card.classList.add('drag-over');
      });
      card.addEventListener('dragleave', () => card.classList.remove('drag-over'));
      card.addEventListener('drop', async (e) => {
        e.preventDefault();
        card.classList.remove('drag-over');
        const srcId = state.draggingAccountId;
        const srcSite = state.draggingAccountSite;
        state.draggingAccountId = '';
        state.draggingAccountSite = '';
        if (!srcId || srcId === acc.id || srcSite !== grp.siteKey) return;
        state.vaultExpandedSites.add(grp.siteKey);
        const res = await api.reorderAccount(srcId, acc.id);
        if (res && res.needUnlock) {
          openVaultLockModal('auto', async () => {
            await api.reorderAccount(srcId, acc.id);
            await refreshVaultData();
          });
          return;
        }
        await refreshVaultData();
        showToast('已更新组内排序（已同步到顶部账号弹窗）', 'success');
      });

      if (!codeOnly) {
        card.querySelector('.acc-user-main').addEventListener('click', async () => {
          if (!acc.username) return;
          await api.copyText(acc.username);
          showToast('已复制账号', 'success');
        });

        const pwTextEl = card.querySelector('.acc-pw-text');
        const pwEyeBtn = card.querySelector('[data-act="toggle-pw"]');
        pwEyeBtn.addEventListener('click', () => {
          const masked = pwTextEl.getAttribute('data-pw-mask') === '1';
          if (masked) {
            pwTextEl.textContent = acc.password || '(空密码)';
            pwTextEl.setAttribute('data-pw-mask', '0');
            pwEyeBtn.innerHTML = eyeOffSvg;
            pwEyeBtn.title = '隐藏密码';
          } else {
            pwTextEl.textContent = '••••••••••••';
            pwTextEl.setAttribute('data-pw-mask', '1');
            pwEyeBtn.innerHTML = eyeOpenSvg;
            pwEyeBtn.title = '查看明文密码';
          }
        });

        const fillBtn = card.querySelector('[data-act="fill"]');
        if (fillBtn) fillBtn.addEventListener('click', () => fillAccountIntoActiveTab(acc, false));

        const fillSubmitBtn = card.querySelector('[data-act="fill-submit"]');
        if (fillSubmitBtn) fillSubmitBtn.addEventListener('click', () => fillAccountIntoActiveTab(acc, true));

        const openBtn = card.querySelector('[data-act="open"]');
        if (openBtn) openBtn.addEventListener('click', () => openAccountInNewTab(acc));

        card.querySelector('[data-act="copy-user"]')?.addEventListener('click', async () => {
          await api.copyText(acc.username);
          showToast('已复制账号', 'success');
        });
        card.querySelector('[data-act="copy-pass"]').addEventListener('click', () => copyAccountPasswordSafe(acc));
        const copyPassBtn2 = card.querySelector('[data-act="copy-pass-btn"]');
        if (copyPassBtn2) copyPassBtn2.addEventListener('click', () => copyAccountPasswordSafe(acc));
      }

      card.querySelector('[data-act="edit"]').addEventListener('click', () => openAccountModal(acc));
      card.querySelector('[data-act="delete"]').addEventListener('click', async () => {
        const ok = await showConfirm(
          `确定要永久删除「${acc.title}」(${acc.username || acc.domain}) 的账号密码吗？此操作无法撤销。`,
          '删除账号确认'
        );
        if (!ok) return;
        const res = await api.deleteAccount(acc.id);
        if (res && res.needUnlock) {
          openVaultLockModal('auto', async () => {
            await api.deleteAccount(acc.id);
            await refreshVaultData();
            showToast('已删除该账号密码');
          });
          return;
        }
        await refreshVaultData();
        showToast('已删除该账号密码');
      });

      if (acc.hasTotp || acc.totpSecret) {
        card.appendChild(createTotpRowElement(acc, isMatched));
      }

      groupBody.appendChild(card);
    }

    groupWrap.appendChild(groupHeader);
    groupWrap.appendChild(groupBody);
    els.vaultList.appendChild(groupWrap);
  }
  refreshVisibleTotpBadges();
}

// ==================== 右上角毛玻璃「保存 / 更新密码」悬浮弹窗 ====================
const quietSavePrompts = new Map();
const promptSalt = crypto.getRandomValues(new Uint32Array(4)).join('-');
async function handleCredentialsCaptured(payload, tab) {
  if (state.isIncognito || !state.settings.autoSavePrompt || !payload?.password || tab.id !== state.activeTabId) return;
  const capturedSite =
    typeof parseSiteIdentityClient === 'function'
      ? parseSiteIdentityClient(payload.url)
      : { host: '', port: '', hostPort: '', appPrefix: '', siteKey: '' };
  const data = JSON.stringify([promptSalt, new URL(payload.url).origin, capturedSite.appPrefix || '', payload.username, payload.password]);
  const key = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(data)))).join('.');
  for (const [k, expiry] of quietSavePrompts) if (expiry <= Date.now()) quietSavePrompts.delete(k);
  if (quietSavePrompts.has(key) || state.pendingCapture) return;
  const check = await api.checkCapturedCredential(payload);
  if (check.action === 'ignore' || check.action === 'unchanged' || state.pendingCapture ||
      quietSavePrompts.has(key) || tab.id !== state.activeTabId || !state.settings.autoSavePrompt) return;

  const domain = capturedSite.siteKey || extractDomainLabel(payload.url) || payload.url;
  const pageTitle = String(payload.title || tab.title || '').trim();
  const cleanTitle = pageTitle && !/^https?:\/\//i.test(pageTitle) ? pageTitle.slice(0, 40) : domain;
  state.pendingCapture = {
    promptKey: key,
    mode: check.action, // 'save' | 'update'
    existing: check.existing || null,
    url: payload.url,
    title: cleanTitle,
    domain,
    siteIdentity: capturedSite,
    username: payload.username || '',
    password: payload.password
  };

  if (els.saveBannerScope) {
    const opts = [];
    if (capturedSite.appPrefix) {
      opts.push({ val: 'app', label: `精准应用 (${capturedSite.hostPort}${capturedSite.appPrefix})` });
    }
    opts.push({ val: 'origin', label: `主机 + 端口 (${capturedSite.hostPort || domain})` });
    if (capturedSite.port || capturedSite.appPrefix) {
      opts.push({ val: 'host', label: `仅主机 / 同 IP 通用 (${capturedSite.host || domain})` });
    }
    els.saveBannerScope.innerHTML = opts
      .map((o) => `<option value="${escapeHtml(o.val)}">${escapeHtml(o.label)}</option>`)
      .join('');
    const defaultScope = check.existing?.matchScope || (capturedSite.appPrefix ? 'app' : 'origin');
    els.saveBannerScope.value = opts.some((o) => o.val === defaultScope) ? defaultScope : opts[0].val;
  }

  const bannerEyeOpenSvg =
    '<svg viewBox="0 0 16 16" fill="none" style="width:15px;height:15px;"><path d="M1.8 8C3.2 5.2 5.4 3.8 8 3.8C10.6 3.8 12.8 5.2 14.2 8C12.8 10.8 10.6 12.2 8 12.2C5.4 12.2 3.2 10.8 1.8 8Z" stroke="currentColor" stroke-width="1.35"/><circle cx="8" cy="8" r="2" stroke="currentColor" stroke-width="1.35"/></svg>';
  els.saveBannerPw.type = 'password';
  els.btnBannerPwEye.innerHTML = bannerEyeOpenSvg;
  els.btnBannerPwEye.title = '查看明文密码';
  els.saveBannerPw.value = payload.password || '';
  els.saveBannerUser.value = payload.username || '';

  if (check.action === 'update') {
    els.saveBannerTitle.textContent = '检测到新密码，更新还是另存？';
    els.saveBannerSub.textContent = `${domain} · 如为堡垒机其他服务器请点“另存为新账号”`;
    els.saveBannerNote.value = check.existing?.title || cleanTitle;
    els.btnBannerSave.textContent = '覆盖更新';
    els.btnBannerSaveNew.classList.remove('hidden');
  } else {
    els.saveBannerTitle.textContent = '是否保存此网站账号密码？';
    els.saveBannerSub.textContent = `${domain} · 密码与账号均可直接修改后保存`;
    els.saveBannerNote.value = cleanTitle;
    els.btnBannerSave.textContent = '立即保存';
    els.btnBannerSaveNew.classList.add('hidden');
  }

  els.saveBanner.classList.remove('hidden');
}

// ==================== 密码库查看密码安全锁与超时管理 ====================
function applyVaultLockState(payload) {
  if (!payload) return;
  state.vaultHasPassword = Boolean(payload.hasPassword);
  state.vaultUnlockedUntil = payload.unlockedUntil === -1 ? Infinity : Number(payload.unlockedUntil || 0);
  if (state.vaultHasPassword && !payload.unlocked) {
    els.vaultDrawer.classList.remove('open');
    els.btnToggleVault.classList.remove('active');
  }
  updateVaultUnlockStatusText();
}

function isVaultUnlocked() {
  if (!state.vaultHasPassword) return true;
  return state.vaultUnlockedUntil === Infinity || Date.now() < state.vaultUnlockedUntil;
}

function grantVaultUnlock(timeoutMin) {
  const mins = typeof timeoutMin === 'number' ? timeoutMin : Number(state.settings.vaultLockTimeoutMin ?? 15);
  state.vaultUnlockedUntil = mins === 0 ? Infinity : Date.now() + mins * 60 * 1000;
  updateVaultUnlockStatusText();
}

async function lockVaultNow(silent = false) {
  await api.lockVault();
  state.vaultUnlockedUntil = 0;
  els.vaultDrawer.classList.remove('open');
  els.btnToggleVault.classList.remove('active');
  await refreshVaultData();
  if (!silent) showToast('密码库已锁定，再次查看或填充需输入查看密码');
}

function updateVaultUnlockStatusText() {
  if (!els.vaultUnlockStatus) return;
  if (!isVaultUnlocked()) {
    els.vaultUnlockStatus.textContent = '已锁定';
    return;
  }
  if (state.vaultUnlockedUntil === Infinity) {
    els.vaultUnlockStatus.textContent = '已解锁 · 本次运行有效';
  } else {
    const remainMin = Math.max(1, Math.ceil((state.vaultUnlockedUntil - Date.now()) / 60000));
    els.vaultUnlockStatus.textContent = `已解锁 · 剩余约 ${remainMin} 分钟`;
  }
}

async function openVaultLockModal(mode = 'auto', onSuccess = null) {
  state.pendingAfterUnlock = onSuccess;
  const hasPw = await api.hasVaultPassword();
  const actualMode = mode === 'auto' ? (hasPw ? 'unlock' : 'setup') : mode;
  state.vaultLockMode = actualMode;

  els.vaultLockInput.value = '';
  els.vaultLockConfirm.value = '';
  els.vaultLockError.classList.add('hidden');
  els.vaultLockTimeout.value = String(state.settings.vaultLockTimeoutMin ?? 15);

  if (actualMode === 'setup') {
    els.vaultLockTitle.textContent = '🔐 首次设置密码库查看密码';
    els.vaultLockDesc.textContent = '为保护本地密码安全，首次打开密码库需设置查看密码及免重复验证时长。';
    els.vaultLockConfirmGroup.classList.remove('hidden');
    els.vaultLockTimeoutGroup.classList.remove('hidden');
    els.btnSubmitVaultLock.textContent = '设置并解锁';
  } else if (actualMode === 'change') {
    els.vaultLockTitle.textContent = '🔐 修改密码库查看密码';
    els.vaultLockDesc.textContent = '请输入新的查看密码，并可同步调整免重复验证时长。';
    els.vaultLockConfirmGroup.classList.remove('hidden');
    els.vaultLockTimeoutGroup.classList.remove('hidden');
    els.btnSubmitVaultLock.textContent = '保存新密码';
  } else {
    els.vaultLockTitle.textContent = '🔐 输入查看密码以解锁密码库';
    els.vaultLockDesc.textContent = '免验证时长已过或密码库已锁定，请输入查看密码继续。';
    els.vaultLockConfirmGroup.classList.add('hidden');
    els.vaultLockTimeoutGroup.classList.add('hidden');
    els.btnSubmitVaultLock.textContent = '解锁查看';
  }

  els.vaultLockModal.classList.remove('hidden');
  els.vaultLockInput.focus();
}

function closeVaultLockModal() {
  els.vaultLockModal.classList.add('hidden');
  state.pendingAfterUnlock = null;
}

async function requestOpenVaultDrawer() {
  if (els.vaultDrawer.classList.contains('open')) {
    els.vaultDrawer.classList.remove('open');
    els.btnToggleVault.classList.remove('active');
    return;
  }
  const hasPw = await api.hasVaultPassword();
  if (hasPw && isVaultUnlocked()) {
    toggleWebPanelDrawer(false);
    updateVaultUnlockStatusText();
    els.vaultDrawer.classList.add('open');
    els.btnToggleVault.classList.add('active');
    if (state.vaultListDirty) renderVaultList();
    return;
  }
  await openVaultLockModal('auto', () => {
    toggleWebPanelDrawer(false);
    updateVaultUnlockStatusText();
    els.vaultDrawer.classList.add('open');
    els.btnToggleVault.classList.add('active');
    if (state.vaultListDirty) renderVaultList();
  });
}

// ==================== 自动生成强密码并保存 ====================
function generateCustomStrongPassword() {
  const len = Number(els.genLenRange.value) || 18;
  let pool = '';
  if (els.genOptUpper.checked) pool += 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  if (els.genOptLower.checked) pool += 'abcdefghijkmnopqrstuvwxyz';
  if (els.genOptNum.checked) pool += '23456789';
  if (els.genOptSym.checked) pool += '!@#$%^&*_-+=';
  if (!pool) {
    els.genOptLower.checked = true;
    pool = 'abcdefghijkmnopqrstuvwxyz23456789';
  }
  const arr = new Uint32Array(len);
  crypto.getRandomValues(arr);
  let out = '';
  for (let i = 0; i < len; i++) out += pool[arr[i] % pool.length];
  els.genPwOutput.value = out;
  els.genLenVal.textContent = String(len);

  let score = 0;
  if (len >= 12) score += 25;
  if (len >= 16) score += 25;
  if (els.genOptUpper.checked) score += 15;
  if (els.genOptLower.checked) score += 10;
  if (els.genOptNum.checked) score += 10;
  if (els.genOptSym.checked) score += 15;
  els.genStrengthBar.style.width = `${Math.min(100, score)}%`;
  if (score >= 85) {
    els.genStrengthBar.style.background = 'var(--success)';
    els.genStrengthText.style.color = 'var(--success)';
    els.genStrengthText.textContent = '极强';
  } else if (score >= 60) {
    els.genStrengthBar.style.background = 'var(--accent)';
    els.genStrengthText.style.color = 'var(--accent)';
    els.genStrengthText.textContent = '较强';
  } else {
    els.genStrengthBar.style.background = 'var(--warning)';
    els.genStrengthText.style.color = 'var(--warning)';
    els.genStrengthText.textContent = '中等';
  }
}

function openStrongPwModal() {
  const tab = getActiveTab();
  hideSitePopover();
  els.genSiteTitle.value = tab && tab.url ? tab.title || extractDomainLabel(tab.url) : '';
  els.genSiteUrl.value = tab && tab.url ? tab.url : '';
  els.genSiteUser.value = '';
  generateCustomStrongPassword();
  els.strongPwModal.classList.remove('hidden');
}

function closeStrongPwModal() {
  els.strongPwModal.classList.add('hidden');
}

// ==================== 书签侧边栏与系统真实图标自动抓取缓存 ====================
const FAVICON_CACHE_KEY = 'orbit_favicon_cache_v1';
const FAVICON_FAIL_KEY = 'orbit_favicon_fail_v1';
let faviconCacheMap = null;
let faviconFailMap = null;
const faviconFetchingOrigins = new Set();

function loadFaviconFailMap() {
  if (faviconFailMap) return faviconFailMap;
  try {
    const raw = localStorage.getItem(FAVICON_FAIL_KEY);
    faviconFailMap = raw ? JSON.parse(raw) : {};
  } catch {
    faviconFailMap = {};
  }
  return faviconFailMap;
}

function markFaviconFailed(origin) {
  if (!origin) return;
  const map = loadFaviconFailMap();
  map[origin] = Date.now();
  try {
    localStorage.setItem(FAVICON_FAIL_KEY, JSON.stringify(map));
  } catch {}
}

function isFaviconInFailCooldown(origin) {
  const map = loadFaviconFailMap();
  const ts = map[origin] || 0;
  return ts > 0 && Date.now() - ts < 12 * 60 * 60 * 1000;
}

function loadFaviconCache() {
  if (faviconCacheMap) return faviconCacheMap;
  try {
    const raw = localStorage.getItem(FAVICON_CACHE_KEY);
    faviconCacheMap = raw ? JSON.parse(raw) : {};
  } catch {
    faviconCacheMap = {};
  }
  return faviconCacheMap;
}

function saveFaviconCache(origin, dataUrl) {
  if (!origin || !dataUrl) return;
  const map = loadFaviconCache();
  if (map[origin] === dataUrl) return;
  map[origin] = dataUrl;
  // 控制缓存上限，保留最近 80 个站点图标
  const keys = Object.keys(map);
  if (keys.length > 80) {
    delete map[keys[0]];
  }
  try {
    localStorage.setItem(FAVICON_CACHE_KEY, JSON.stringify(map));
  } catch {}
}

function getOriginSafe(url) {
  try {
    return new URL(url).origin;
  } catch {
    return '';
  }
}

async function captureAndCacheSiteFavicon(pageUrl, iconUrl = '') {
  const origin = getOriginSafe(pageUrl);
  if (!origin || !api.fetchSiteFavicon) return '';
  const map = loadFaviconCache();
  if (map[origin] && !iconUrl) return map[origin];
  if (!iconUrl && isFaviconInFailCooldown(origin)) return '';
  if (faviconFetchingOrigins.has(origin)) return '';
  faviconFetchingOrigins.add(origin);
  try {
    const res = await api.fetchSiteFavicon({ pageUrl, iconUrl });
    if (res && res.ok && res.dataUrl) {
      const changed = map[origin] !== res.dataUrl;
      saveFaviconCache(origin, res.dataUrl);
      if (changed) {
        // 立刻刷新侧边书签栏中的所有匹配图标
        renderBookmarks();
      }
      return res.dataUrl;
    } else if (!iconUrl) {
      markFaviconFailed(origin);
    }
  } catch {
    if (!iconUrl) markFaviconFailed(origin);
  } finally {
    faviconFetchingOrigins.delete(origin);
  }
  return '';
}

function getFaviconUrl(url) {
  const origin = getOriginSafe(url);
  if (!origin) return '';
  const map = loadFaviconCache();
  if (map[origin]) return map[origin];
  return `${origin}/favicon.ico`;
}

function getInitialChar(title, url, notes = '') {
  const cleanNote = String(notes || '').replace(/^[\s\-_:：·,，.。/\\()（）【】[\]]+/, '').trim();
  const s = (cleanNote || title || extractDomainLabel(url) || 'W').trim();
  return s.charAt(0).toUpperCase();
}

function createFaviconBox(title, url) {
  const box = document.createElement('div');
  box.className = 'bm-favicon-box';
  const fallback = getInitialChar(title, url);
  const origin = getOriginSafe(url);
  const map = loadFaviconCache();
  const cached = origin ? map[origin] : '';
  const fav = cached || getFaviconUrl(url);
  if (fav) {
    const img = document.createElement('img');
    img.src = fav;
    img.alt = '';
    img.onerror = () => {
      box.textContent = fallback;
      // 直接请求 /favicon.ico 失败（如内网自签证书或非标图标路径），延迟 1.2 秒后台低优先级抓取，不抢首屏资源
      if (!cached && url && /^https?:\/\//i.test(url) && !isFaviconInFailCooldown(origin)) {
        setTimeout(() => {
          captureAndCacheSiteFavicon(url, '').then((dataUrl) => {
            if (dataUrl && box.isConnected) {
              box.textContent = '';
              const retryImg = document.createElement('img');
              retryImg.src = dataUrl;
              retryImg.alt = '';
              box.appendChild(retryImg);
            }
          });
        }, 1200);
      }
    };
    box.appendChild(img);
  } else {
    box.textContent = fallback;
  }
  return box;
}

let hoveredBookmark = null;
let hoveredFolderName = null;
let hoverCardHideTimer = null;

function hideAllBookmarkFlyouts() {
  els.bmHoverCard.classList.add('hidden');
  els.bmFolderCard.classList.add('hidden');
  hoveredBookmark = null;
  hoveredFolderName = null;
}

function showBookmarkHoverCard(bm, anchorEl) {
  clearTimeout(hoverCardHideTimer);
  els.bmFolderCard.classList.add('hidden');
  hoveredFolderName = null;
  hoveredBookmark = bm;
  els.bmHcTitle.textContent = bm.title || extractDomainLabel(bm.url) || '书签';
  els.bmHcFolder.textContent = bm.folder || '常用';
  els.bmHcUrl.textContent = bm.url || '';

  const wsRect = $('workspace').getBoundingClientRect();
  const dockRect = els.bookmarksSidebar.getBoundingClientRect();
  const rect = anchorEl.getBoundingClientRect();
  const cardHeight = 122;
  let top = rect.top - wsRect.top + rect.height / 2 - cardHeight / 2;
  top = Math.max(12, Math.min(wsRect.height - cardHeight - 12, top));
  const left = Math.max(76, Math.round(dockRect.right - wsRect.left + 10));
  els.bmHoverCard.style.left = `${left}px`;
  els.bmHoverCard.style.top = `${top}px`;
  els.bmHoverCard.classList.remove('hidden');
}

function showBookmarkFolderCard(folderName, items, anchorEl) {
  clearTimeout(hoverCardHideTimer);
  els.bmHoverCard.classList.add('hidden');
  hoveredBookmark = null;
  hoveredFolderName = folderName;

  const activeUrl = getActiveTab()?.url || '';
  els.bmFcName.textContent = folderName;
  els.bmFcCount.textContent = `${items.length} 项`;
  els.bmFcList.innerHTML = '';

  if (items.length === 0) {
    els.bmFcList.innerHTML = '<div class="empty-state" style="padding:18px 10px;">此分组暂无书签，点击右上角「+ 添加」</div>';
  }

  for (const bm of items) {
    const row = document.createElement('div');
    row.className = `bm-fc-item ${activeUrl && activeUrl === bm.url ? 'active-url' : ''}`;
    row.draggable = true;
    row.addEventListener('dragstart', (e) => {
      state.draggingBookmarkId = bm.id;
      if (e.dataTransfer) {
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', bm.id);
      }
    });
    row.addEventListener('dragend', () => {
      state.draggingBookmarkId = null;
      els.bookmarksTree.querySelectorAll('.drag-over').forEach((n) => n.classList.remove('drag-over'));
    });
    row.appendChild(createFaviconBox(bm.title, bm.url));

    const meta = document.createElement('div');
    meta.className = 'bm-fc-item-meta';
    meta.innerHTML = `
      <div class="bm-fc-item-title">${escapeHtml(bm.title || extractDomainLabel(bm.url))}${bm.openInContainer ? '<span class="bm-container-pill">容器</span>' : ''}</div>
      <div class="bm-fc-item-url">${escapeHtml(extractDomainLabel(bm.url) || bm.url)}</div>
    `;
    row.appendChild(meta);

    const acts = document.createElement('div');
    acts.className = 'bm-fc-item-acts';
    acts.innerHTML = `
      <button class="find-nav-btn" data-act="container" title="在独立多开容器中打开">⊞</button>
      <button class="find-nav-btn" data-act="newtab" title="新标签页打开">↗</button>
      <button class="find-nav-btn" data-act="edit" title="编辑书签">✎</button>
      <button class="find-nav-btn" data-act="del" title="删除书签">✕</button>
    `;
    acts.querySelector('[data-act="container"]').addEventListener('click', (e) => {
      e.stopPropagation();
      hideAllBookmarkFlyouts();
      openBookmarkSmart(bm, { forceContainer: true });
    });
    acts.querySelector('[data-act="newtab"]').addEventListener('click', (e) => {
      e.stopPropagation();
      hideAllBookmarkFlyouts();
      createTab(bm.url);
    });
    acts.querySelector('[data-act="edit"]').addEventListener('click', (e) => {
      e.stopPropagation();
      hideAllBookmarkFlyouts();
      openBookmarkModal(bm);
    });
    acts.querySelector('[data-act="del"]').addEventListener('click', async (e) => {
      e.stopPropagation();
      await api.removeBookmark(bm.id);
      await refreshBookmarks();
      const remaining = state.bookmarks.filter((b) => (b.folder || '常用') === folderName);
      if (remaining.length > 0) showBookmarkFolderCard(folderName, remaining, anchorEl);
      else hideAllBookmarkFlyouts();
      showToast('已删除书签');
    });
    row.appendChild(acts);

    row.addEventListener('click', (e) => {
      hideAllBookmarkFlyouts();
      if (e.ctrlKey || e.metaKey) createTab(bm.url);
      else openBookmarkSmart(bm);
    });
    els.bmFcList.appendChild(row);
  }

  const wsRect = $('workspace').getBoundingClientRect();
  const dockRect = els.bookmarksSidebar.getBoundingClientRect();
  const rect = anchorEl.getBoundingClientRect();
  const estHeight = Math.min(360, 62 + items.length * 52);
  let top = rect.top - wsRect.top + rect.height / 2 - estHeight / 2;
  top = Math.max(12, Math.min(wsRect.height - estHeight - 12, top));
  const left = Math.max(76, Math.round(dockRect.right - wsRect.left + 10));
  els.bmFolderCard.style.left = `${left}px`;
  els.bmFolderCard.style.top = `${top}px`;
  els.bmFolderCard.classList.remove('hidden');
}

function scheduleHideBookmarkHoverCard() {
  clearTimeout(hoverCardHideTimer);
  hoverCardHideTimer = setTimeout(() => {
    hideAllBookmarkFlyouts();
  }, 200);
}

const bookmarkTones = new Map(Object.entries({
  靛蓝:'#385bbb', 松绿:'#15735f', 紫罗兰:'#7451ad', 琥珀:'#965615', 玫红:'#aa4064', 青蓝:'#146e91'
}));

function bookmarkInitials(name) {
  const words = name.match(/[a-zA-Z0-9]+/g);
  if (words && !/\p{Script=Han}/u.test(name)) {
    return (words.length > 1 ? words[0][0]+words[1][0] : words[0].slice(0,2)).toUpperCase();
  }
  return Array.from(name.replace(/[^\p{L}\p{N}]/gu,'')).slice(0,2).join('') || '组';
}

function readBookmarkIcon(name) {
  try { return JSON.parse(localStorage.getItem('orbit.bm.icon.' + name)) || {}; }
  catch { return {}; }
}

function paintBookmarkIcon(el, name, options = readBookmarkIcon(name)) {
  const hash = Array.from(name).reduce((n,c) => (n*31+c.codePointAt(0))>>>0,0);
  el.className = 'bm-monogram';
  el.style.setProperty('--bm-tone', bookmarkTones.get(options.tone) || [...bookmarkTones.values()][hash % bookmarkTones.size]);
  el.textContent = Array.from(String(options.short || '').trim() || bookmarkInitials(name)).slice(0,2).join('');
}

function saveBookmarkIcon(name, oldName = '') {
  try {
    const key = 'orbit.bm.icon.';
    if (name && name !== '常用' && (name === oldName || !state.bookmarkFolders.includes(name))) {
      const short = $('bm-short').value.trim();
      const tone = $('bm-tone').value;
      if (short || tone) localStorage.setItem(key + name, JSON.stringify({short,tone}));
      else localStorage.removeItem(key + name);
    }
    if (oldName && oldName !== name) localStorage.removeItem(key + oldName);
  } catch { showToast('图标设置未能保存', 'error'); }
}

async function refreshBookmarks() {
  const [bookmarks, folders] = await Promise.all([api.listBookmarks(), api.listBookmarkFolders()]);
  state.bookmarks = bookmarks;
  state.bookmarkFolders = folders;
  updateFolderSuggestions();
  renderBookmarksSidebar();
  updateNavControls();
}

function updateFolderSuggestions() {
  if (!els.bmFolderSuggestions) return;
  const presets = ['常用', '工作', '开发', '学习', '娱乐', '工具'];
  const all = [...new Set([...presets, ...state.bookmarkFolders])];
  els.bmFolderSuggestions.innerHTML = all.map((f) => `<option value="${escapeHtml(f)}"></option>`).join('');
}

function renderBookmarksSidebar() {
  if (!els.bookmarksTree) return;
  const activeTab = getActiveTab();
  const activeUrl = activeTab?.url || '';

  els.bookmarksTree.innerHTML = '';
  if (state.bookmarks.length === 0 && state.bookmarkFolders.length === 0) return;

  // 「常用」分组直接平铺为独立图标；其他分组（含空分组）聚合为 iOS 风格 2x2 迷你图标毛玻璃文件夹
  const pinnedItems = [];
  const folders = new Map();
  for (const f of state.bookmarkFolders) {
    if (f && f !== '常用') folders.set(f, []);
  }
  for (const bm of state.bookmarks) {
    const folder = (bm.folder || '常用').trim() || '常用';
    if (folder === '常用') {
      pinnedItems.push(bm);
    } else {
      if (!folders.has(folder)) folders.set(folder, []);
      folders.get(folder).push(bm);
    }
  }

  for (const bm of pinnedItems) {
    const btn = document.createElement('button');
    btn.className = `dock-bm-btn ${activeUrl && activeUrl === bm.url ? 'active-url' : ''} ${bm.openInContainer ? 'is-container-bm' : ''}`;
    btn.dataset.bmId = bm.id;
    btn.dataset.bmUrl = bm.url;
    btn.draggable = true;
    btn.appendChild(createFaviconBox(bm.title, bm.url));

    btn.addEventListener('dragstart', (e) => {
      state.draggingBookmarkId = bm.id;
      btn.classList.add('dragging');
      hideAllBookmarkFlyouts();
      if (e.dataTransfer) {
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', bm.id);
      }
    });
    btn.addEventListener('dragend', () => {
      state.draggingBookmarkId = null;
      btn.classList.remove('dragging');
      els.bookmarksTree.querySelectorAll('.drag-over').forEach((n) => n.classList.remove('drag-over'));
    });
    btn.addEventListener('dragover', (e) => {
      if (!state.draggingBookmarkId || state.draggingBookmarkId === bm.id) return;
      e.preventDefault();
      btn.classList.add('drag-over');
    });
    btn.addEventListener('dragleave', () => btn.classList.remove('drag-over'));
    btn.addEventListener('drop', async (e) => {
      e.preventDefault();
      btn.classList.remove('drag-over');
      if (!state.draggingBookmarkId || state.draggingBookmarkId === bm.id) return;
      await api.reorderBookmark({ sourceId: state.draggingBookmarkId, targetId: bm.id, targetFolder: '常用' });
      state.draggingBookmarkId = null;
      await refreshBookmarks();
    });

    btn.addEventListener('mouseenter', () => showBookmarkHoverCard(bm, btn));
    btn.addEventListener('mouseleave', scheduleHideBookmarkHoverCard);
    btn.addEventListener('click', (e) => {
      hideAllBookmarkFlyouts();
      if (e.ctrlKey || e.metaKey) createTab(bm.url);
      else openBookmarkSmart(bm);
    });
    btn.addEventListener('auxclick', (e) => {
      if (e.button === 1) {
        e.preventDefault();
        hideAllBookmarkFlyouts();
        createTab(bm.url);
      }
    });
    els.bookmarksTree.appendChild(btn);
  }

  if (pinnedItems.length > 0 && folders.size > 0) {
    const divider = document.createElement('div');
    divider.className = 'dock-group-divider';
    els.bookmarksTree.appendChild(divider);
  }

  for (const [folderName, items] of folders.entries()) {
    const hasActive = Boolean(activeUrl && items.some((b) => b.url === activeUrl));
    const folderBtn = document.createElement('button');
    folderBtn.className = `dock-folder-btn ${hasActive ? 'active-url' : ''}`;
    folderBtn.dataset.folderName = folderName;
    folderBtn.title = `${folderName} (${items.length}) · 可将左侧书签拖入此分组`;

    folderBtn.addEventListener('dragover', (e) => {
      if (!state.draggingBookmarkId) return;
      e.preventDefault();
      folderBtn.classList.add('drag-over');
    });
    folderBtn.addEventListener('dragleave', () => folderBtn.classList.remove('drag-over'));
    folderBtn.addEventListener('drop', async (e) => {
      e.preventDefault();
      folderBtn.classList.remove('drag-over');
      if (!state.draggingBookmarkId) return;
      await api.reorderBookmark({ sourceId: state.draggingBookmarkId, targetId: null, targetFolder: folderName });
      state.draggingBookmarkId = null;
      await refreshBookmarks();
      showToast(`已移入分组「${folderName}」`, 'success');
    });

    const icon = document.createElement('span');
    paintBookmarkIcon(icon, folderName);
    folderBtn.setAttribute('aria-label', folderName);
    folderBtn.appendChild(icon);

    folderBtn.addEventListener('mouseenter', () => showBookmarkFolderCard(folderName, items, folderBtn));
    folderBtn.addEventListener('mouseleave', scheduleHideBookmarkHoverCard);
    folderBtn.addEventListener('click', () => showBookmarkFolderCard(folderName, items, folderBtn));

    els.bookmarksTree.appendChild(folderBtn);
  }
}

function syncBookmarksActiveState() {
  if (!els.bookmarksTree) return;
  const activeUrl = getActiveTab()?.url || '';
  els.bookmarksTree.querySelectorAll('.dock-bm-btn').forEach((btn) => {
    btn.classList.toggle('active-url', Boolean(activeUrl && btn.dataset.bmUrl === activeUrl));
  });
  els.bookmarksTree.querySelectorAll('.dock-folder-btn').forEach((btn) => {
    const folder = btn.dataset.folderName || '';
    const hasActive = Boolean(
      activeUrl && state.bookmarks.some((b) => (b.folder || '常用') === folder && b.url === activeUrl)
    );
    btn.classList.toggle('active-url', hasActive);
  });
}

// ==================== 运维工作台 (Ops Dashboard：文档看板 / 批量导入 / 待办 / 脚本库) ====================
function detectOpsDocType(url) {
  const u = String(url || '').toLowerCase();
  if (u.includes('docs.qq.com/sheet')) {
    return {
      cls: 'qq-sheet',
      label: '腾讯表格',
      svg: '<svg viewBox="0 0 24 24" fill="none"><rect x="3.5" y="4" width="17" height="16" rx="3.5" fill="currentColor" fill-opacity="0.22"/><rect x="3.5" y="4" width="17" height="4.8" rx="2" fill="currentColor" fill-opacity="0.55"/><rect x="5.5" y="11" width="5.5" height="2.8" rx="0.9" fill="currentColor"/><rect x="13" y="11" width="5.5" height="2.8" rx="0.9" fill="currentColor" fill-opacity="0.65"/><rect x="5.5" y="15.3" width="5.5" height="2.8" rx="0.9" fill="currentColor" fill-opacity="0.65"/><rect x="13" y="15.3" width="5.5" height="2.8" rx="0.9" fill="currentColor"/></svg>'
    };
  }
  if (u.includes('docs.qq.com')) {
    return {
      cls: 'qq-doc',
      label: '腾讯文档',
      svg: '<svg viewBox="0 0 24 24" fill="none"><path d="M6.5 3.5H14L19 8.5V18.5C19 19.6 18.1 20.5 17 20.5H6.5C5.4 20.5 4.5 19.6 4.5 18.5V5.5C4.5 4.4 5.4 3.5 6.5 3.5Z" fill="currentColor" fill-opacity="0.24"/><path d="M13.5 3.5V8.5C13.5 9.05 13.95 9.5 14.5 9.5H19" fill="currentColor" fill-opacity="0.55"/><rect x="8" y="12" width="8" height="1.8" rx="0.9" fill="currentColor"/><rect x="8" y="15.4" width="5.2" height="1.8" rx="0.9" fill="currentColor"/></svg>'
    };
  }
  if (u.includes('kdocs.cn') || u.includes('wps.cn')) {
    return {
      cls: 'kdocs',
      label: '金山文档',
      svg: '<svg viewBox="0 0 24 24" fill="none"><rect x="3.5" y="3.5" width="17" height="17" rx="4.5" fill="currentColor" fill-opacity="0.22"/><path d="M6.8 8.5L9.7 15.6L12 10.6L14.3 15.6L17.2 8.5" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>'
    };
  }
  if (/^https?:\/\/(localhost|\d{1,3}(\.\d{1,3}){3})(:\d+)?/i.test(u)) {
    return {
      cls: 'intranet',
      label: '内网系统',
      svg: '<svg viewBox="0 0 24 24" fill="none"><rect x="3.5" y="4.2" width="17" height="6.8" rx="2.4" fill="currentColor" fill-opacity="0.3"/><rect x="3.5" y="13" width="17" height="6.8" rx="2.4" fill="currentColor" fill-opacity="0.18"/><circle cx="7.6" cy="7.6" r="1.4" fill="currentColor"/><rect x="11" y="6.8" width="6" height="1.6" rx="0.8" fill="currentColor" fill-opacity="0.7"/><circle cx="7.6" cy="16.4" r="1.4" fill="currentColor"/><rect x="11" y="15.6" width="6" height="1.6" rx="0.8" fill="currentColor" fill-opacity="0.7"/></svg>'
    };
  }
  return {
    cls: 'web',
    label: '在线网页',
    svg: '<svg viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="8.5" fill="currentColor" fill-opacity="0.22"/><circle cx="12" cy="12" r="8.5" stroke="currentColor" stroke-width="1.8"/><ellipse cx="12" cy="12" rx="3.8" ry="8.5" stroke="currentColor" stroke-width="1.6"/><path d="M4 12H20" stroke="currentColor" stroke-width="1.6"/></svg>'
  };
}

let lastSyncedOpsShareFingerprint = '';
let opsShareBaselineReady = false;

function computeOpsShareFingerprint(ob) {
  const b = ob || {};
  try {
    return JSON.stringify({
      groups: b.groups || [],
      items: b.items || [],
      snippetCategories: b.snippetCategories || [],
      snippets: b.snippets || [],
      contacts: b.contacts || [],
      kbEntries: b.kbEntries || [],
      releases: b.releases || [],
      serverSystems: b.serverSystems || [],
      servers: b.servers || []
    });
  } catch {
    return '';
  }
}

function updateHomeShareDirtyDot() {
  const dot = $('home-share-dirty-dot');
  if (!dot) return;
  const cur = computeOpsShareFingerprint(state.opsBoard);
  if (!opsShareBaselineReady) {
    lastSyncedOpsShareFingerprint = cur;
    opsShareBaselineReady = true;
    dot.classList.add('hidden');
    return;
  }
  const isDirty = Boolean(cur && cur !== lastSyncedOpsShareFingerprint);
  dot.classList.toggle('hidden', !isDirty);
}

function markOpsShareClean() {
  lastSyncedOpsShareFingerprint = computeOpsShareFingerprint(state.opsBoard);
  opsShareBaselineReady = true;
  $('home-share-dirty-dot')?.classList.add('hidden');
}

async function refreshOpsBoard() {
  state.opsBoard = await api.getOpsBoard();
  updateOpsGroupDatalist();
  renderOpsGroupsAndCards();
  renderOpsTodos();
  renderOpsSnippets();
  renderOpsReleases();
  renderPhonebookList();
  renderKbModal();
  updateOpsKpis();
  updateHomeShareDirtyDot();
}

function updateOpsKpis() {
  const ob = state.opsBoard || {};
  const items = ob.items || [];
  const todos = ob.todos || [];
  const pendingTodos = todos.filter((t) => !t.done);
  const snippets = ob.snippets || [];
  const accounts = state.allAccounts || [];

  if (els.opsKpiDocs) els.opsKpiDocs.textContent = String(items.length);
  if (els.opsKpiDocsSub) {
    els.opsKpiDocsSub.textContent = items.length > 0 ? `最近：${items[0].title}` : '支持微信群公告批量导入';
  }
  if (els.opsKpiTodos) els.opsKpiTodos.textContent = String(pendingTodos.length);
  if (window.OrbitPanda && typeof window.OrbitPanda.updateTodoCount === 'function') {
    window.OrbitPanda.updateTodoCount(pendingTodos.length);
  }
  if (els.opsKpiTodosSub) {
    const doneCount = todos.length - pendingTodos.length;
    els.opsKpiTodosSub.textContent =
      todos.length === 0
        ? '今日无待办事项'
        : pendingTodos.length > 0
        ? `已完成 ${doneCount}/${todos.length} · ${pendingTodos[0].text}`
        : `今日 ${todos.length} 项待办已全部完成`;
  }
  if (els.opsKpiSnippets) els.opsKpiSnippets.textContent = String(snippets.length);
  if (els.opsKpiSnippetsSub) {
    els.opsKpiSnippetsSub.textContent = snippets.length > 0 ? `最近：${snippets[0].title}` : '点击直达一键复制命令';
  }
  if (els.opsKpiAccounts) els.opsKpiAccounts.textContent = String(accounts.length);
  if (els.opsKpiAccountsSub) {
    els.opsKpiAccountsSub.textContent =
      accounts.length > 0 ? `最近使用：${accounts[0].title || accounts[0].domain}` : '本机加密 · 点击查看账号';
  }
  if (els.railVaultBadge) els.railVaultBadge.textContent = String(accounts.length);
}

function intToIp(num) {
  return [(num >>> 24) & 255, (num >>> 16) & 255, (num >>> 8) & 255, num & 255].join('.');
}

function calculateCidrOrInstant(raw) {
  const text = String(raw || '').trim();
  if (!text) return '输入 IP/掩码 实时算网段与可用范围，或粘贴时间戳秒转北京时间';

  const cidrMatch = text.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})(?:\/(\d{1,2}))?$/);
  if (cidrMatch) {
    const octets = [Number(cidrMatch[1]), Number(cidrMatch[2]), Number(cidrMatch[3]), Number(cidrMatch[4])];
    const prefix = cidrMatch[5] !== undefined ? Number(cidrMatch[5]) : 24;
    if (octets.every((o) => o >= 0 && o <= 255) && prefix >= 0 && prefix <= 32) {
      const ipInt = (((octets[0] << 24) | (octets[1] << 16) | (octets[2] << 8) | octets[3]) >>> 0);
      const maskInt = prefix === 0 ? 0 : ((~0 << (32 - prefix)) >>> 0);
      const netInt = (ipInt & maskInt) >>> 0;
      const bcastInt = (netInt | ((~maskInt) >>> 0)) >>> 0;
      const usableCount = prefix === 32 ? 1 : prefix === 31 ? 2 : Math.max(0, 2 ** (32 - prefix) - 2);
      const firstHost = prefix >= 31 ? intToIp(netInt) : intToIp((netInt + 1) >>> 0);
      const lastHost = prefix >= 31 ? intToIp(bcastInt) : intToIp((bcastInt - 1) >>> 0);
      return [
        `网段：${intToIp(netInt)}/${prefix}　掩码：${intToIp(maskInt)}`,
        `可用：${firstHost} ~ ${lastHost}（共 ${usableCount} 台）`,
        `广播：${intToIp(bcastInt)}`
      ].join('\n');
    }
  }

  // 日期字符串转 Unix 时间戳（如 2026-12-25 12:00:00 或 2026-12-25）
  if (/^\d{4}[-/]\d{1,2}[-/]\d{1,2}(\s+\d{1,2}:\d{1,2}(:\d{1,2})?)?$/.test(text)) {
    const normalized = text.replace(/\//g, '-').replace(' ', 'T');
    const parsedMs = Date.parse(normalized.includes('T') ? normalized : `${normalized}T00:00:00`);
    if (Number.isFinite(parsedMs)) {
      const sec = Math.floor(parsedMs / 1000);
      return `秒级时间戳：${sec}\n毫秒时间戳：${parsedMs}`;
    }
  }

  if (window.VaultInstantTools) {
    const res = window.VaultInstantTools.evaluateInstantQuery(text);
    if (res && res.length > 0) {
      return res.map((r) => `[${r.badge}] ${r.title}`).join('\n');
    }
  }
  return '示例：10.253.234.190/24、1700000000、2026-12-25 12:00:00 或 128*8';
}

function updateOpsGroupDatalist() {
  if (!els.opsGroupDatalist) return;
  const groups = state.opsBoard.groups || [];
  els.opsGroupDatalist.innerHTML = groups.map((g) => `<option value="${escapeHtml(g)}"></option>`).join('');
}

function hideOpsMovePopover() {
  const pop = $('ops-move-popover');
  if (pop) pop.classList.add('hidden');
}

async function moveOpsItemToGroup(item, targetGroup) {
  if (!item || !targetGroup || item.group === targetGroup) return;
  await api.saveOpsItem({
    id: item.id,
    title: item.title,
    url: item.url,
    group: targetGroup,
    note: item.note || ''
  });
  await refreshOpsBoard();
  showToast(`已将「${item.title}」移至分组「${targetGroup}」`, 'success');
}

function openOpsMovePopover(item, anchorBtn) {
  const pop = $('ops-move-popover');
  const list = $('ops-move-list');
  const head = pop ? pop.querySelector('.ops-move-head') : null;
  if (!pop || !list) return;
  if (head) head.textContent = '移动到分组';
  const groups = state.opsBoard.groups || [];
  list.innerHTML = '';
  for (const grp of groups) {
    const isCur = item.group === grp;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `ops-move-item ${isCur ? 'current' : ''}`;
    btn.innerHTML = `<span>${escapeHtml(grp)}</span><span>${isCur ? '✓' : ''}</span>`;
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      hideOpsMovePopover();
      if (!isCur) await moveOpsItemToGroup(item, grp);
    });
    list.appendChild(btn);
  }
  const rect = anchorBtn.getBoundingClientRect();
  pop.classList.remove('hidden');
  const popRect = pop.getBoundingClientRect();
  let left = rect.right - popRect.width;
  if (left < 12) left = rect.left;
  if (left + popRect.width > window.innerWidth - 12) left = window.innerWidth - popRect.width - 12;
  let top = rect.bottom + 6;
  if (top + popRect.height > window.innerHeight - 12) top = Math.max(12, rect.top - popRect.height - 6);
  pop.style.left = `${Math.round(left)}px`;
  pop.style.top = `${Math.round(top)}px`;
}

function updateOpsBatchBarUI() {
  const bar = $('ops-batch-bar');
  const btnToggle = $('btn-ops-batch-move');
  const countEl = $('ops-batch-count');
  const sel = $('ops-batch-target-group');
  if (!bar) return;
  bar.classList.toggle('hidden', !state.opsBatchMode);
  if (btnToggle) {
    btnToggle.classList.toggle('active', state.opsBatchMode);
    btnToggle.textContent = state.opsBatchMode ? '完成分组' : '批量分组';
  }
  if (countEl) countEl.textContent = `已选 ${state.opsSelectedIds.size} 张卡片`;
  if (sel) {
    const groups = state.opsBoard.groups || [];
    const prev = sel.value;
    sel.innerHTML = groups.map((g) => `<option value="${escapeHtml(g)}">${escapeHtml(g)}</option>`).join('');
    if (prev && groups.includes(prev)) sel.value = prev;
  }
}

// ==================== 「今日轻享」轻松治愈画布（替代首屏密密麻麻文档） ====================
const ORBIT_CHILL_QUOTES = [
  { text: '慢一点也没关系，系统稳稳跑着，你也在稳稳发光。', tag: '今日慢节奏' },
  { text: '今天的目标很简单：不背锅、不加班、准点下班喝杯好喝的。', tag: '打工人准则' },
  { text: '重启能解决 90% 的问题，深呼吸和一杯热茶能解决剩下的 10%。', tag: '运维哲学' },
  { text: '服务器需要定期巡检，你的好心情也需要每天充充电。', tag: '能量补给' },
  { text: '所有没报警的安静时刻，都是你过去细心排查换来的底气。', tag: '给自己的赞' },
  { text: '风平浪静就是运维界最高级别的浪漫，祝你今天 0 告警。', tag: '今日祈福' },
  { text: '工作是做不完的，但今天的晚风和落日只出现这一次。', tag: '下班倒计时' },
  { text: '遇到棘手问题先别慌，站起来接杯水，答案常常在路上冒出来。', tag: '松弛感' },
  { text: '把复杂的留给脚本，把轻松的留给自己。', tag: '效率哲学' },
  { text: '生活不是 24 小时高可用集群，偶尔也要允许自己低功耗运行。', tag: '放空一下' },
  { text: '别盯着进度条焦虑啦，抬头看看窗外，今天天气不错。', tag: '护眼提醒' },
  { text: '代码和工单都有边界，但你的快乐没有上限。', tag: '好心情' },
  { text: '备份做好了，心就定了一半；咖啡泡好了，今天稳了一大半。', tag: '开工仪式' },
  { text: '今天也是顺顺利利、全绿无报错的一天。', tag: '全绿通行' }
];

const ORBIT_ALMANAC_GOOD = [
  '喝杯热咖啡 / 奶茶',
  '伸个懒腰护颈椎',
  '准点打卡下班',
  '把好用的脚本存进库',
  '提前做好数据备份',
  '听一首喜欢的歌',
  '午休小睡 15 分钟',
  '和同事分享一条段子'
];

const ORBIT_ALMANAC_AVOID = [
  '周五 17:30 动生产环境',
  '不看日志凭感觉猜原因',
  '连续久坐不喝水',
  '没做备份直接覆盖文件',
  '带着焦虑过完今天',
  '在非必要细节上内耗'
];

let chillQuoteOffset = 0;

function computeWorkdayProgress() {
  const now = new Date();
  const dow = now.getDay();
  const isWeekend = dow === 0 || dow === 6;
  const offStr = (state.settings && state.settings.offWorkTime) || '18:00';
  const m = String(offStr).match(/^(\d{1,2}):(\d{2})$/);
  const offH = m ? Number(m[1]) : 18;
  const offM = m ? Number(m[2]) : 0;
  const startMin = 9 * 60;
  const endMin = offH * 60 + offM;
  const curMin = now.getHours() * 60 + now.getMinutes();

  if (isWeekend && state.settings?.offWorkWeekends !== false) {
    return { pct: 100, statusText: '周末愉快 · 尽情享受自由时光', remainText: '今日免搬砖 🎉', offStr };
  }
  if (curMin >= endMin) {
    return { pct: 100, statusText: '今日搬砖圆满收工！', remainText: `已过下班时间 ${offStr} ✨`, offStr };
  }
  if (curMin <= startMin) {
    const diff = endMin - curMin;
    return {
      pct: 0,
      statusText: '元气满满的新一天即将开始',
      remainText: `距 ${offStr} 下班还有 ${Math.floor(diff / 60)} 小时 ${diff % 60} 分`,
      offStr
    };
  }
  const pct = Math.min(99, Math.max(1, Math.round(((curMin - startMin) / Math.max(1, endMin - startMin)) * 100)));
  const remain = endMin - curMin;
  return {
    pct,
    statusText: `今日搬砖进度 ${pct}%`,
    remainText: `距 ${offStr} 下班还有 ${Math.floor(remain / 60)} 小时 ${remain % 60} 分`,
    offStr
  };
}

function syncOrbitChillModeClasses(isChill) {
  const mainEl = document.querySelector('.orbit-main');
  if (mainEl) {
    mainEl.classList.toggle('is-chill-mode', isChill);
    mainEl.classList.toggle('is-docs-mode', !isChill);
  }
  if (window.OrbitPanda && typeof window.OrbitPanda.syncCornerNap === 'function') {
    window.OrbitPanda.syncCornerNap(!isChill, () => {
      state.opsActiveGroup = '__chill__';
      state.opsPage = 1;
      if (state.opsBatchMode) {
        state.opsBatchMode = false;
        state.opsSelectedIds.clear();
      }
      renderOpsGroupsAndCards();
    });
  }
}

function renderOrbitChillHome(container, groups, itemsCount) {
  const prog = computeWorkdayProgress();
  const todoCount = Number(els.opsKpiTodos?.textContent || 0) || 0;

  if (window.OrbitPanda && typeof window.OrbitPanda.renderChillStage === 'function') {
    window.OrbitPanda.renderChillStage(container, {
      prog,
      groups,
      itemsCount,
      todoCount,
      onOpenTodos: () => {
        if (typeof openOrbitQuickDrawer === 'function') openOrbitQuickDrawer('todos');
      }
    });
    return;
  }

  // 兜底：若模块未加载则展示极简语录
  const today = new Date();
  const daySeed = today.getFullYear() * 1000 + (today.getMonth() + 1) * 40 + today.getDate();
  const quote = ORBIT_CHILL_QUOTES[(daySeed + chillQuoteOffset) % ORBIT_CHILL_QUOTES.length];
  const wrap = document.createElement('div');
  wrap.className = 'orbit-chill-home';
  wrap.innerHTML = `<div class="orbit-chill-quote-text">“${escapeHtml(quote.text)}”</div>`;
  container.appendChild(wrap);
}

function renderOpsGroupsAndCards() {
  if (!els.opsGroupTabs || !els.opsCardsContainer) return;
  const groups = state.opsBoard.groups || [];
  const items = state.opsBoard.items || [];
  const q = state.opsSearchQuery.trim().toLowerCase();

  // 若正在搜索或进入批量分组模式，自动切到「全部」展示文档
  if ((q || state.opsBatchMode) && state.opsActiveGroup === '__chill__') {
    state.opsActiveGroup = '全部';
  }
  if (state.opsActiveGroup !== '__chill__' && state.opsActiveGroup !== '全部' && !groups.includes(state.opsActiveGroup)) {
    state.opsActiveGroup = '__chill__';
  }

  // 同步清爽轻享模式 / 文档模式布局类及角落打盹小红熊猫
  syncOrbitChillModeClasses(state.opsActiveGroup === '__chill__');

  // 渲染顶部分组标签条（首个为「✨ 今日轻享」，点击其他标签切到对应在线文档）
  els.opsGroupTabs.innerHTML = '';
  const tabNames = ['__chill__', '全部', ...groups];
  for (const name of tabNames) {
    const btn = document.createElement('button');
    btn.className = `ops-group-tab ${state.opsActiveGroup === name ? 'active' : ''}`;
    if (name === '__chill__') {
      btn.textContent = '✨ 今日轻享';
      btn.title = '轻松愉快的主页面（需要看文档时点右侧分组标签切换）';
    } else {
      const count = name === '全部' ? items.length : items.filter((i) => i.group === name).length;
      btn.textContent = name === '全部' ? `全部文档 ${count}` : `${name} ${count}`;
      if (name !== '全部') {
        btn.title = `点击查看「${name}」· 支持将卡片拖到此标签移入`;
        btn.addEventListener('dragover', (e) => {
          if (!state.draggingOpsItemId) return;
          e.preventDefault();
          btn.classList.add('drag-over');
        });
        btn.addEventListener('dragleave', () => btn.classList.remove('drag-over'));
        btn.addEventListener('drop', async (e) => {
          e.preventDefault();
          btn.classList.remove('drag-over');
          const draggedId = state.draggingOpsItemId || e.dataTransfer?.getData('text/plain');
          state.draggingOpsItemId = null;
          const targetItem = (state.opsBoard.items || []).find((i) => i.id === draggedId);
          if (targetItem) await moveOpsItemToGroup(targetItem, name);
        });
      }
    }
    btn.addEventListener('click', () => {
      state.opsActiveGroup = name;
      state.opsPage = 1;
      if (name === '__chill__' && state.opsBatchMode) {
        state.opsBatchMode = false;
        state.opsSelectedIds.clear();
      }
      renderOpsGroupsAndCards();
    });
    els.opsGroupTabs.appendChild(btn);
  }

  updateOpsBatchBarUI();

  els.opsCardsContainer.innerHTML = '';

  // 默认首屏：「✨ 今日轻享」轻松治愈画布
  if (state.opsActiveGroup === '__chill__') {
    renderOrbitChillHome(els.opsCardsContainer, groups, items.length);
    return;
  }

  // 过滤卡片
  const filtered = items.filter((item) => {
    if (state.opsActiveGroup !== '全部' && item.group !== state.opsActiveGroup) return false;
    if (!q) return true;
    return `${item.title} ${item.url} ${item.group} ${item.note || ''}`.toLowerCase().includes(q);
  });
  if (items.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'ops-empty-hero';
    empty.innerHTML = `
      <div class="ops-empty-icon-row" aria-hidden="true">
        <span class="ops-tile-icon qq-sheet">${detectOpsDocType('https://docs.qq.com/sheet/demo').svg}</span>
        <span class="ops-tile-icon qq-doc">${detectOpsDocType('https://docs.qq.com/doc/demo').svg}</span>
        <span class="ops-tile-icon kdocs">${detectOpsDocType('https://kdocs.cn/l/demo').svg}</span>
        <span class="ops-tile-icon intranet">${detectOpsDocType('https://10.0.0.1').svg}</span>
      </div>
      <div class="ops-empty-title">打造你的专属运维导航面板</div>
      <div class="ops-empty-desc">支持一键粘贴微信群公告（一行标题 + 一行链接），自动识别腾讯表格 / 金山文档 / 内网系统并生成图标卡片。</div>
      <div class="ops-empty-btns">
        <button type="button" class="btn-primary-sm" data-empty-act="bulk">批量粘贴群公告导入</button>
        <button type="button" class="btn-ghost-sm" data-empty-act="add">+ 手动添加一张卡片</button>
      </div>
    `;
    empty.querySelector('[data-empty-act="bulk"]').addEventListener('click', openOpsBulkModal);
    empty.querySelector('[data-empty-act="add"]').addEventListener('click', () => openOpsItemModal(null));
    els.opsCardsContainer.appendChild(empty);
    return;
  }

  // 若选中了具体分组，始终显示分组重命名/删除轻量条（即使当前分组为空）
  if (state.opsActiveGroup !== '全部') {
    const grp = state.opsActiveGroup;
    const bar = document.createElement('div');
    bar.className = 'orbit-group-bar-mini';
    bar.innerHTML = `
      <span>当前分组：<strong>${escapeHtml(grp)}</strong>（${filtered.length} 项）</span>
      <div class="ops-group-acts">
        <button type="button" class="acc-op-btn" data-grp-act="add" title="在此分组添加卡片">＋</button>
        <button type="button" class="acc-op-btn" data-grp-act="rename" title="重命名此分组">✎</button>
        ${groups.length > 1 ? '<button type="button" class="acc-op-btn danger" data-grp-act="del" title="删除此分组">✕</button>' : ''}
      </div>
    `;
    bar.querySelector('[data-grp-act="add"]').addEventListener('click', () => openOpsItemModal(null, grp));
    bar.querySelector('[data-grp-act="rename"]').addEventListener('click', () => openOpsGroupModal('rename', grp));
    const delGrpBtn = bar.querySelector('[data-grp-act="del"]');
    if (delGrpBtn) {
      delGrpBtn.addEventListener('click', async () => {
        const ok = await showConfirm(`确定删除分组「${grp}」吗？（组内卡片将安全移至第一个分组）`, '删除运维分组');
        if (!ok) return;
        await api.deleteOpsGroup(grp);
        await refreshOpsBoard();
        showToast(`已删除分组「${grp}」`);
      });
    }
    els.opsCardsContainer.appendChild(bar);
  }

  if (filtered.length === 0) {
    if (!q && state.opsActiveGroup !== '全部') {
      const targetGrp = state.opsActiveGroup;
      const box = document.createElement('div');
      box.className = 'ops-empty-group-box';
      box.innerHTML = `
        <div>分组「<strong>${escapeHtml(targetGrp)}</strong>」暂无卡片</div>
        <div>你可以从「全部」直接<strong>拖拽卡片</strong>到上方分组标签，或进入批量分组模式快速移入。</div>
        <div class="ops-empty-group-acts">
          <button type="button" class="btn-primary-sm" data-empty-grp="batch">去「全部」批量移入卡片</button>
          <button type="button" class="btn-ghost-sm" data-empty-grp="add">+ 在此分组新建卡片</button>
        </div>
      `;
      box.querySelector('[data-empty-grp="batch"]').addEventListener('click', () => {
        state.opsActiveGroup = '全部';
        state.opsBatchMode = true;
        state.opsSelectedIds.clear();
        renderOpsGroupsAndCards();
        const sel = $('ops-batch-target-group');
        if (sel) sel.value = targetGrp;
      });
      box.querySelector('[data-empty-grp="add"]').addEventListener('click', () => openOpsItemModal(null, targetGrp));
      els.opsCardsContainer.appendChild(box);
    } else {
      els.opsCardsContainer.innerHTML += '<div class="empty-state">未找到匹配的运维文档或系统，按 Enter 可直接联网搜索</div>';
    }
    return;
  }

  const isListView = state.opsViewMode === 'list';
  document.querySelectorAll('.ops-view-btn[data-ops-view]').forEach((b) => {
    b.classList.toggle('active', b.dataset.opsView === state.opsViewMode);
  });

  const pageSize = Number(state.opsPageSize) || 0;
  const isScrollAll = pageSize === 0;
  const totalPages = isScrollAll ? 1 : Math.max(1, Math.ceil(filtered.length / pageSize));
  if (state.opsPage > totalPages) state.opsPage = totalPages;
  if (state.opsPage < 1) state.opsPage = 1;
  const startIdx = isScrollAll ? 0 : (state.opsPage - 1) * pageSize;
  const visibleItems = isScrollAll ? filtered : filtered.slice(startIdx, startIdx + pageSize);

  const gridWrap = document.createElement('div');
  gridWrap.className = isScrollAll ? 'orbit-docs-scroll-wrap' : 'orbit-docs-page-wrap';
  const grid = document.createElement('div');
  grid.className = isListView ? 'orbit-docs-list' : 'orbit-docs-grid';

  visibleItems.forEach((item) => {
    const badge = detectOpsDocType(item.url);
    const subText = item.note
      ? item.note
      : state.opsActiveGroup === '全部' && item.group && item.group !== '常用在线文档'
      ? `${badge.label} · ${item.group}`
      : badge.label;
    const isSelected = state.opsBatchMode && state.opsSelectedIds.has(item.id);

    const card = document.createElement('div');
    card.className = `orbit-doc-tile ${isListView ? 'list-mode' : 'compact-mode'} ${state.opsBatchMode ? 'batch-mode' : ''} ${isSelected ? 'batch-selected' : ''}`;
    card.draggable = !state.opsBatchMode;
    card.title = state.opsBatchMode
      ? '点击选中 / 取消选中此卡片'
      : `${item.title}\n${item.url}\n提示：可拖拽到上方分组标签移动 · Shift+点击小窗预览`;
    card.innerHTML = `
      <span class="orbit-doc-ico ${badge.cls}">${badge.svg}</span>
      <div class="orbit-doc-main">
        <div class="orbit-doc-title">${escapeHtml(item.title)}</div>
        ${isListView ? '' : `<div class="orbit-doc-sub">${escapeHtml(subText)}</div>`}
      </div>
      ${isListView ? `<span class="orbit-doc-list-meta">${escapeHtml(subText)}</span>` : ''}
      ${
        state.opsBatchMode
          ? `<span class="ops-batch-check">${isSelected ? '✓' : ''}</span>`
          : `<div class="orbit-doc-ops">
        <button type="button" class="acc-op-btn" data-act="move" title="移动到其他分组">
          <svg viewBox="0 0 16 16" fill="none"><path d="M2.5 5.2C2.5 4.4 3.1 3.8 3.9 3.8H6.5L7.8 5.2H12.1C12.9 5.2 13.5 5.8 13.5 6.6V11.6C13.5 12.4 12.9 13 12.1 13H3.9C3.1 13 2.5 12.4 2.5 11.6V5.2Z" stroke="currentColor" stroke-width="1.25" stroke-linejoin="round"/><path d="M6.8 9.2H10.5M9 7.7L10.5 9.2L9 10.7" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round"/></svg>
        </button>
        <button type="button" class="acc-op-btn" data-act="copy" title="复制链接">
          <svg viewBox="0 0 16 16" fill="none"><rect x="5.2" y="5.2" width="7.6" height="8.2" rx="1.6" stroke="currentColor" stroke-width="1.3"/><path d="M3.2 10.5V4.2C3.2 3.3 3.9 2.6 4.8 2.6H10" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>
        </button>
        <button type="button" class="acc-op-btn" data-act="edit" title="编辑卡片">
          <svg viewBox="0 0 16 16" fill="none"><path d="M11.2 2.8L13.2 4.8L5.6 12.4L3 13L3.6 10.4L11.2 2.8Z" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/></svg>
        </button>
        <button type="button" class="acc-op-btn danger" data-act="del" title="删除卡片">
          <svg viewBox="0 0 16 16" fill="none"><path d="M4 4L12 12M12 4L4 12" stroke="currentColor" stroke-width="1.35" stroke-linecap="round"/></svg>
        </button>
      </div>`
      }
    `;

    if (!state.opsBatchMode) {
      card.addEventListener('dragstart', (e) => {
        state.draggingOpsItemId = item.id;
        card.classList.add('dragging');
        if (e.dataTransfer) {
          e.dataTransfer.effectAllowed = 'move';
          e.dataTransfer.setData('text/plain', item.id);
        }
      });
      card.addEventListener('dragend', () => {
        state.draggingOpsItemId = null;
        card.classList.remove('dragging');
        els.opsGroupTabs.querySelectorAll('.drag-over').forEach((el) => el.classList.remove('drag-over'));
      });
      card.querySelector('[data-act="move"]').addEventListener('click', (e) => {
        e.stopPropagation();
        openOpsMovePopover(item, e.currentTarget);
      });
      card.querySelector('[data-act="copy"]').addEventListener('click', async (e) => {
        e.stopPropagation();
        await api.copyText(item.url);
        showToast('已复制文档链接', 'success');
      });
      card.querySelector('[data-act="edit"]').addEventListener('click', (e) => {
        e.stopPropagation();
        openOpsItemModal(item);
      });
      card.querySelector('[data-act="del"]').addEventListener('click', async (e) => {
        e.stopPropagation();
        await api.deleteOpsItem(item.id);
        await refreshOpsBoard();
        showToast('已移除卡片');
      });
      card.addEventListener('click', (e) => {
        if (e.shiftKey) openPeekModal(item.url);
        else if (e.ctrlKey || e.metaKey) createTab(item.url);
        else openBookmarkSmart(item.url);
      });
    } else {
      card.addEventListener('click', () => {
        if (state.opsSelectedIds.has(item.id)) state.opsSelectedIds.delete(item.id);
        else state.opsSelectedIds.add(item.id);
        renderOpsGroupsAndCards();
      });
    }
    grid.appendChild(card);
  });
  gridWrap.appendChild(grid);
  els.opsCardsContainer.appendChild(gridWrap);

  // 分页与显示模式栏（多于 9 张或处于分页模式时展示，避免看板被无限拉长）
  if (filtered.length > 9 || totalPages > 1 || isScrollAll) {
    const pager = document.createElement('div');
    pager.className = 'ops-pager-bar';
    const infoText = isScrollAll
      ? `共 ${filtered.length} 项 · 内部滚动模式`
      : `共 ${filtered.length} 项 · 第 ${state.opsPage} / ${totalPages} 页`;
    pager.innerHTML = `
      <span class="ops-pager-info">${infoText}</span>
      <div class="ops-pager-controls">
        ${
          !isScrollAll && totalPages > 1
            ? `<button type="button" class="ops-page-btn" data-pg="prev" ${state.opsPage <= 1 ? 'disabled' : ''}>‹ 上一页</button>
               <span class="ops-page-nums"></span>
               <button type="button" class="ops-page-btn" data-pg="next" ${state.opsPage >= totalPages ? 'disabled' : ''}>下一页 ›</button>`
            : ''
        }
        <select class="ops-page-size-select" title="切换每页卡片数或内部滚动模式">
          <option value="9" ${pageSize === 9 ? 'selected' : ''}>每页 9 张（宽松）</option>
          <option value="12" ${pageSize === 12 ? 'selected' : ''}>每页 12 张</option>
          <option value="15" ${pageSize === 15 ? 'selected' : ''}>每页 15 张</option>
          <option value="0" ${pageSize === 0 ? 'selected' : ''}>全部（内部滚动）</option>
        </select>
      </div>
    `;
    const numsWrap = pager.querySelector('.ops-page-nums');
    if (numsWrap) {
      for (let p = 1; p <= totalPages; p++) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = `ops-page-num ${p === state.opsPage ? 'active' : ''}`;
        b.textContent = String(p);
        b.addEventListener('click', () => {
          state.opsPage = p;
          renderOpsGroupsAndCards();
        });
        numsWrap.appendChild(b);
      }
    }
    const prevBtn = pager.querySelector('[data-pg="prev"]');
    if (prevBtn) {
      prevBtn.addEventListener('click', () => {
        if (state.opsPage > 1) {
          state.opsPage--;
          renderOpsGroupsAndCards();
        }
      });
    }
    const nextBtn = pager.querySelector('[data-pg="next"]');
    if (nextBtn) {
      nextBtn.addEventListener('click', () => {
        if (state.opsPage < totalPages) {
          state.opsPage++;
          renderOpsGroupsAndCards();
        }
      });
    }
    const sizeSel = pager.querySelector('.ops-page-size-select');
    if (sizeSel) {
      sizeSel.addEventListener('change', () => {
        const nextSize = Number(sizeSel.value);
        state.opsPageSize = Number.isFinite(nextSize) ? nextSize : 15;
        state.opsPage = 1;
        try {
          localStorage.setItem('orbit-ops-page-size', String(state.opsPageSize));
        } catch {}
        renderOpsGroupsAndCards();
      });
    }
    els.opsCardsContainer.appendChild(pager);
  }
}

function renderOpsTodos() {
  if (!els.opsTodoList) return;
  const todos = state.opsBoard.todos || [];
  const pendingCount = todos.filter((t) => !t.done).length;
  const doneCount = todos.length - pendingCount;
  const pct = todos.length > 0 ? Math.round((doneCount / todos.length) * 100) : 0;
  if (els.opsTodoCount) els.opsTodoCount.textContent = String(pendingCount);
  if (els.opsTodoPct) els.opsTodoPct.textContent = `已完成 ${doneCount} / ${todos.length}`;
  if (els.opsTodoProgressBar) els.opsTodoProgressBar.style.width = `${pct}%`;

  if (todos.length === 0) {
    els.opsTodoList.innerHTML = '<div class="empty-state" style="padding:12px;">暂无待办事项，随时记录今日工单或交接</div>';
    return;
  }

  els.opsTodoList.innerHTML = '';
  for (const td of todos) {
    const row = document.createElement('div');
    row.className = `ops-todo-item ${td.done ? 'done' : ''}`;
    row.innerHTML = `
      <input type="checkbox" ${td.done ? 'checked' : ''} />
      <span class="ops-todo-text">${escapeHtml(td.text)}</span>
      <button type="button" class="acc-op-btn danger" title="删除">✕</button>
    `;
    const toggle = async () => {
      await api.toggleOpsTodo(td.id);
      await refreshOpsBoard();
    };
    row.querySelector('input').addEventListener('change', toggle);
    row.querySelector('.ops-todo-text').addEventListener('click', toggle);
    row.querySelector('button').addEventListener('click', async () => {
      await api.deleteOpsTodo(td.id);
      await refreshOpsBoard();
    });
    els.opsTodoList.appendChild(row);
  }
}

async function moveOpsSnippetToCategory(sn, targetCat) {
  if (!sn || !targetCat || (sn.category || 'Linux') === targetCat) return;
  await api.saveOpsSnippet({
    id: sn.id,
    title: sn.title,
    category: targetCat,
    content: sn.content,
    note: sn.note || ''
  });
  await refreshOpsBoard();
  showToast(`已将脚本「${sn.title}」移至分类「${targetCat}」`, 'success');
}

function openSnippetMovePopover(sn, anchorBtn) {
  const pop = $('ops-move-popover');
  const list = $('ops-move-list');
  const head = pop ? pop.querySelector('.ops-move-head') : null;
  if (!pop || !list) return;
  if (head) head.textContent = '移动脚本到分类';
  const cats = state.opsBoard.snippetCategories || ['Linux', 'SQL', 'Docker', '网络排查', '常用话术'];
  list.innerHTML = '';
  for (const cat of cats) {
    const isCur = (sn.category || 'Linux') === cat;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `ops-move-item ${isCur ? 'current' : ''}`;
    btn.innerHTML = `<span>${escapeHtml(cat)}</span><span>${isCur ? '✓' : ''}</span>`;
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      hideOpsMovePopover();
      if (!isCur) await moveOpsSnippetToCategory(sn, cat);
    });
    list.appendChild(btn);
  }
  const rect = anchorBtn.getBoundingClientRect();
  pop.classList.remove('hidden');
  const popRect = pop.getBoundingClientRect();
  let left = rect.right - popRect.width;
  if (left < 12) left = rect.left;
  if (left + popRect.width > window.innerWidth - 12) left = window.innerWidth - popRect.width - 12;
  let top = rect.bottom + 6;
  if (top + popRect.height > window.innerHeight - 12) top = Math.max(12, rect.top - popRect.height - 6);
  pop.style.left = `${Math.round(left)}px`;
  pop.style.top = `${Math.round(top)}px`;
}

function renderOpsSnippets() {
  if (!els.opsSnippetList || !els.opsSnippetCats) return;
  const snippets = state.opsBoard.snippets || [];
  const storedCats = Array.isArray(state.opsBoard.snippetCategories) && state.opsBoard.snippetCategories.length > 0
    ? state.opsBoard.snippetCategories
    : ['Linux', 'SQL', 'Docker', '网络排查', '常用话术'];
  const mergedCats = [...storedCats];
  for (const s of snippets) {
    const sc = s.category || 'Linux';
    if (!mergedCats.includes(sc)) mergedCats.push(sc);
  }

  // 同步脚本新建/编辑弹窗中的分类下拉建议
  const catDatalist = $('ops-snippet-cat-list');
  if (catDatalist) {
    catDatalist.innerHTML = mergedCats.map((c) => `<option value="${escapeHtml(c)}"></option>`).join('');
  }

  if (els.opsSnippetCount) els.opsSnippetCount.textContent = String(snippets.length);

  const cats = ['全部', ...mergedCats];
  if (!cats.includes(state.opsSnippetCat)) state.opsSnippetCat = '全部';

  els.opsSnippetCats.innerHTML = '';
  for (const c of cats) {
    const cnt = c === '全部' ? snippets.length : snippets.filter((s) => (s.category || 'Linux') === c).length;
    const pill = document.createElement('button');
    pill.className = `cat-pill ${state.opsSnippetCat === c ? 'active' : ''}`;
    pill.textContent = `${c} ${cnt}`;
    if (c !== '全部') {
      pill.title = `查看「${c}」分类 · 可将下方脚本直接拖到此标签移入`;
      pill.addEventListener('dragover', (e) => {
        if (!state.draggingSnippetId) return;
        e.preventDefault();
        pill.classList.add('drag-over');
      });
      pill.addEventListener('dragleave', () => pill.classList.remove('drag-over'));
      pill.addEventListener('drop', async (e) => {
        e.preventDefault();
        pill.classList.remove('drag-over');
        const draggedId = state.draggingSnippetId || e.dataTransfer?.getData('text/plain');
        state.draggingSnippetId = null;
        const targetSn = (state.opsBoard.snippets || []).find((s) => s.id === draggedId);
        if (targetSn) await moveOpsSnippetToCategory(targetSn, c);
      });
    }
    pill.addEventListener('click', () => {
      state.opsSnippetCat = c;
      renderOpsSnippets();
    });
    els.opsSnippetCats.appendChild(pill);
  }

  const q = (state.opsSnippetQuery || state.opsSearchQuery).trim().toLowerCase();
  const filtered = snippets.filter((s) => {
    if (state.opsSnippetCat !== '全部' && (s.category || 'Linux') !== state.opsSnippetCat) return false;
    if (!q) return true;
    return `${s.title} ${s.category || ''} ${s.content} ${s.note || ''}`.toLowerCase().includes(q);
  });

  els.opsSnippetList.innerHTML = '';

  // 选中具体分类时显示轻量管理条（新建 / 重命名 / 删除分类）
  if (state.opsSnippetCat !== '全部') {
    const curCat = state.opsSnippetCat;
    const bar = document.createElement('div');
    bar.className = 'orbit-group-bar-mini';
    bar.innerHTML = `
      <span>当前分类：<strong>${escapeHtml(curCat)}</strong>（${filtered.length} 条）</span>
      <div class="ops-group-acts">
        <button type="button" class="acc-op-btn" data-scat-act="add" title="在此分类新建脚本">＋</button>
        <button type="button" class="acc-op-btn" data-scat-act="rename" title="重命名此分类">✎</button>
        ${mergedCats.length > 1 ? '<button type="button" class="acc-op-btn danger" data-scat-act="del" title="删除此分类">✕</button>' : ''}
      </div>
    `;
    bar.querySelector('[data-scat-act="add"]').addEventListener('click', () => openOpsSnippetModal(null, curCat));
    bar.querySelector('[data-scat-act="rename"]').addEventListener('click', () => openSnippetCatModal('rename', curCat));
    const delBtn = bar.querySelector('[data-scat-act="del"]');
    if (delBtn) {
      delBtn.addEventListener('click', async () => {
        const ok = await showConfirm(`确定删除脚本分类「${curCat}」吗？（该分类下的脚本将安全移至第一个分类）`, '删除脚本分类');
        if (!ok) return;
        await api.deleteOpsSnippetCategory(curCat);
        state.opsSnippetCat = '全部';
        await refreshOpsBoard();
        showToast(`已删除脚本分类「${curCat}」`);
      });
    }
    els.opsSnippetList.appendChild(bar);
  }

  if (filtered.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    empty.style.padding = '14px';
    empty.textContent =
      !q && state.opsSnippetCat !== '全部'
        ? `分类「${state.opsSnippetCat}」暂无脚本，可将其他脚本直接拖到上方分类标签，或点「＋」新建`
        : '未找到匹配的脚本，点击右上角「+ 新建脚本」保存常用命令或 SQL';
    els.opsSnippetList.appendChild(empty);
    return;
  }

  for (const sn of filtered) {
    const card = document.createElement('div');
    card.className = 'ops-snippet-card';
    card.draggable = true;
    card.title = '支持拖拽到上方分类标签移动分类';
    const catLower = String(sn.category || 'Linux').toLowerCase();
    const catCls = catLower.includes('sql') ? 'sql' : catLower.includes('docker') ? 'docker' : catLower.includes('网') ? 'net' : catLower.includes('话术') ? 'text' : 'shell';
    card.innerHTML = `
      <div class="ops-sn-head">
        <div class="ops-sn-title-wrap">
          <span class="ops-sn-cat ${catCls}">${escapeHtml(sn.category || 'Linux')}</span>
          <span class="ops-sn-title" title="${escapeHtml(sn.title)}">${escapeHtml(sn.title)}</span>
        </div>
        <div class="ops-sn-acts">
          <button type="button" class="ops-sn-copy-btn" data-act="copy" title="一键复制脚本">
            <svg viewBox="0 0 16 16" fill="none"><rect x="5.2" y="5.2" width="7.6" height="8.2" rx="1.6" stroke="currentColor" stroke-width="1.3"/><path d="M3.2 10.5V4.2C3.2 3.3 3.9 2.6 4.8 2.6H10" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>
            复制
          </button>
          <button type="button" class="acc-op-btn" data-act="move" title="移动到其他分类">
            <svg viewBox="0 0 16 16" fill="none"><path d="M2.5 5.2C2.5 4.4 3.1 3.8 3.9 3.8H6.5L7.8 5.2H12.1C12.9 5.2 13.5 5.8 13.5 6.6V11.6C13.5 12.4 12.9 13 12.1 13H3.9C3.1 13 2.5 12.4 2.5 11.6V5.2Z" stroke="currentColor" stroke-width="1.25" stroke-linejoin="round"/><path d="M6.8 9.2H10.5M9 7.7L10.5 9.2L9 10.7" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round"/></svg>
          </button>
          <button type="button" class="acc-op-btn" data-act="edit" title="编辑脚本">
            <svg viewBox="0 0 16 16" fill="none"><path d="M11.2 2.8L13.2 4.8L5.6 12.4L3 13L3.6 10.4L11.2 2.8Z" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/></svg>
          </button>
          <button type="button" class="acc-op-btn danger" data-act="del" title="删除脚本">
            <svg viewBox="0 0 16 16" fill="none"><path d="M4 4L12 12M12 4L4 12" stroke="currentColor" stroke-width="1.35" stroke-linecap="round"/></svg>
          </button>
        </div>
      </div>
      <div class="ops-sn-term">
        <span class="ops-sn-prompt">$</span>
        <pre class="ops-sn-code" title="点击展开 / 收起完整脚本">${escapeHtml(sn.content)}</pre>
      </div>
      ${sn.note ? `<div class="ops-sn-note">${escapeHtml(sn.note)}</div>` : ''}
    `;
    card.addEventListener('dragstart', (e) => {
      state.draggingSnippetId = sn.id;
      card.classList.add('dragging');
      if (e.dataTransfer) {
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', sn.id);
      }
    });
    card.addEventListener('dragend', () => {
      state.draggingSnippetId = null;
      card.classList.remove('dragging');
      els.opsSnippetCats.querySelectorAll('.drag-over').forEach((el) => el.classList.remove('drag-over'));
    });
    const codeEl = card.querySelector('.ops-sn-code');
    codeEl.addEventListener('click', () => codeEl.classList.toggle('expanded'));
    card.querySelector('[data-act="copy"]').addEventListener('click', async () => {
      await api.copyText(sn.content);
      showToast(`已复制脚本：${sn.title}`, 'success');
    });
    card.querySelector('[data-act="move"]').addEventListener('click', (e) => {
      e.stopPropagation();
      openSnippetMovePopover(sn, e.currentTarget);
    });
    card.querySelector('[data-act="edit"]').addEventListener('click', () => openOpsSnippetModal(sn));
    card.querySelector('[data-act="del"]').addEventListener('click', async () => {
      const ok = await showConfirm(`确定删除常用脚本「${sn.title}」吗？`, '删除脚本');
      if (!ok) return;
      await api.deleteOpsSnippet(sn.id);
      await refreshOpsBoard();
      showToast('已删除脚本');
    });
    els.opsSnippetList.appendChild(card);
  }
}

function formatNowForDatetimeLocal() {
  const bj = new Date(Date.now() + 8 * 3600 * 1000);
  const p = (n) => String(n).padStart(2, '0');
  return `${bj.getUTCFullYear()}-${p(bj.getUTCMonth() + 1)}-${p(bj.getUTCDate())}T${p(bj.getUTCHours())}:${p(bj.getUTCMinutes())}`;
}

function renderOpsReleases() {
  const listEl = $('ops-release-list');
  const countEl = $('ops-release-count');
  const latestBadge = $('ops-latest-version-badge');
  const latestTimeEl = $('ops-latest-version-time');
  if (!listEl) return;

  const releases = Array.isArray(state.opsBoard.releases) ? state.opsBoard.releases : [];
  if (countEl) countEl.textContent = `${releases.length} 条`;
  if (latestBadge) {
    if (releases.length > 0) {
      latestBadge.textContent = releases[0].version;
      latestBadge.dataset.ver = releases[0].version;
      latestBadge.classList.remove('hidden');
    } else {
      latestBadge.classList.add('hidden');
    }
  }
  if (latestTimeEl) {
    latestTimeEl.textContent = releases.length > 0 ? `更新于 ${releases[0].updatedAt}` : '点击展开登记版本号';
  }

  if (releases.length === 0) {
    listEl.innerHTML = '<div class="empty-state" style="padding:12px;">暂无版本更新记录，可在上方登记维修资金系统的版本号与更新时间</div>';
    return;
  }

  listEl.innerHTML = '';
  releases.forEach((rel, idx) => {
    const row = document.createElement('div');
    row.className = `ops-release-item ${idx === 0 ? 'is-latest' : ''}`;
    const isTest = String(rel.env || '').includes('测试') || String(rel.env || '').includes('预');
    row.innerHTML = `
      <span class="ops-rel-dot" title="${idx === 0 ? '最新版本' : '历史版本'}"></span>
      <span class="ops-rel-ver">${escapeHtml(rel.version)}</span>
      <span class="ops-rel-env ${isTest ? 'is-test' : ''}">${escapeHtml(rel.env || '生产环境')}</span>
      <span class="ops-rel-note" title="${escapeHtml(rel.note || '')}">${escapeHtml(rel.note || '常规版本更新')}</span>
      <span class="ops-rel-time">${escapeHtml(rel.updatedAt || '')}</span>
      <div class="ops-rel-acts">
        <button type="button" class="acc-op-btn" data-act="copy" title="复制版本与更新时间">
          <svg viewBox="0 0 16 16" fill="none"><rect x="5.2" y="5.2" width="7.6" height="8.2" rx="1.6" stroke="currentColor" stroke-width="1.3"/><path d="M3.2 10.5V4.2C3.2 3.3 3.9 2.6 4.8 2.6H10" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>
        </button>
        <button type="button" class="acc-op-btn danger" data-act="del" title="删除记录">
          <svg viewBox="0 0 16 16" fill="none"><path d="M4 4L12 12M12 4L4 12" stroke="currentColor" stroke-width="1.35" stroke-linecap="round"/></svg>
        </button>
      </div>
    `;
    row.querySelector('[data-act="copy"]').addEventListener('click', async () => {
      const summary = `维修资金系统 ${rel.version}（${rel.env || '生产环境'}）· 更新时间：${rel.updatedAt}${rel.note ? ` · ${rel.note}` : ''}`;
      await api.copyText(summary);
      showToast(`已复制版本信息：${rel.version}`, 'success');
    });
    row.querySelector('[data-act="del"]').addEventListener('click', async () => {
      const ok = await showConfirm(`确定删除版本记录「${rel.version}（${rel.updatedAt}）」吗？`, '删除版本记录');
      if (!ok) return;
      await api.deleteOpsRelease(rel.id);
      await refreshOpsBoard();
      showToast(`已删除版本记录 ${rel.version}`);
    });
    listEl.appendChild(row);
  });
}

function openOpsItemModal(item = null, defaultGroup = '') {
  const firstGroup = (state.opsBoard.groups && state.opsBoard.groups[0]) || '常用在线文档';
  if (item) {
    els.opsItemModalTitle.textContent = '编辑运维卡片';
    els.opsItemId.value = item.id;
    els.opsItemTitle.value = item.title || '';
    els.opsItemUrl.value = item.url || '';
    els.opsItemGroup.value = item.group || firstGroup;
    els.opsItemNote.value = item.note || '';
  } else {
    els.opsItemModalTitle.textContent = '添加运维文档 / 系统卡片';
    els.opsItemId.value = '';
    els.opsItemTitle.value = '';
    els.opsItemUrl.value = '';
    els.opsItemGroup.value = defaultGroup || (state.opsActiveGroup !== '全部' && state.opsActiveGroup !== '__chill__' ? state.opsActiveGroup : firstGroup);
    els.opsItemNote.value = '';
  }
  els.opsItemModal.classList.remove('hidden');
  els.opsItemTitle.focus();
}

function closeOpsItemModal() {
  if (els.opsItemModal) els.opsItemModal.classList.add('hidden');
}

function openOpsBulkModal() {
  const firstGroup = (state.opsBoard.groups && state.opsBoard.groups[0]) || '常用在线文档';
  els.opsBulkGroup.value = state.opsActiveGroup !== '全部' && state.opsActiveGroup !== '__chill__' ? state.opsActiveGroup : firstGroup;
  els.opsBulkText.value = '';
  els.opsBulkModal.classList.remove('hidden');
  els.opsBulkText.focus();
}

function closeOpsBulkModal() {
  if (els.opsBulkModal) els.opsBulkModal.classList.add('hidden');
}

function openOpsSnippetModal(sn = null, defaultCat = '') {
  const firstCat = (state.opsBoard.snippetCategories && state.opsBoard.snippetCategories[0]) || 'Linux';
  if (sn) {
    els.opsSnippetModalTitle.textContent = '编辑常用脚本';
    els.opsSnippetId.value = sn.id;
    els.opsSnippetTitle.value = sn.title || '';
    els.opsSnippetCat.value = sn.category || firstCat;
    els.opsSnippetContent.value = sn.content || '';
    els.opsSnippetNote.value = sn.note || '';
  } else {
    els.opsSnippetModalTitle.textContent = '新建常用脚本';
    els.opsSnippetId.value = '';
    els.opsSnippetTitle.value = '';
    els.opsSnippetCat.value = defaultCat || (state.opsSnippetCat !== '全部' ? state.opsSnippetCat : firstCat);
    els.opsSnippetContent.value = '';
    els.opsSnippetNote.value = '';
  }
  els.opsSnippetModal.classList.remove('hidden');
  els.opsSnippetTitle.focus();
}

function closeOpsSnippetModal() {
  if (els.opsSnippetModal) els.opsSnippetModal.classList.add('hidden');
}

let opsGroupRenameTarget = '';
let snippetCatRenameTarget = '';
function openOpsGroupModal(mode = 'create', oldName = '') {
  opsGroupRenameTarget = oldName;
  folderModalMode = mode === 'rename' ? 'ops-rename' : 'ops-create';
  els.folderModalTitle.textContent = mode === 'rename' ? `重命名运维分组「${oldName}」` : '新建运维分组';
  els.folderNameInput.value = mode === 'rename' ? oldName : '';
  $('bm-icon-fields').classList.toggle('hidden', !['create','rename'].includes(folderModalMode));
  els.folderModal.classList.remove('hidden');
  els.folderNameInput.focus();
  els.folderNameInput.select();
}

function openSnippetCatModal(mode = 'create', oldName = '') {
  snippetCatRenameTarget = oldName;
  folderModalMode = mode === 'rename' ? 'snippet-cat-rename' : 'snippet-cat-create';
  els.folderModalTitle.textContent = mode === 'rename' ? `重命名脚本分类「${oldName}」` : '新建脚本分类';
  els.folderNameInput.value = mode === 'rename' ? oldName : '';
  $('bm-icon-fields').classList.toggle('hidden', !['create','rename'].includes(folderModalMode));
  els.folderModal.classList.remove('hidden');
  els.folderNameInput.focus();
  els.folderNameInput.select();
}

function openBookmarkModal(bm = null, defaultFolder = '常用') {
  const tab = getActiveTab();
  if (bm) {
    els.bookmarkModalTitle.textContent = '编辑书签';
    els.bmId.value = bm.id;
    els.bmTitle.value = bm.title || '';
    els.bmUrl.value = bm.url || '';
    els.bmFolder.value = bm.folder || '常用';
    if (els.bmOpenContainer) els.bmOpenContainer.checked = Boolean(bm.openInContainer);
  } else {
    els.bookmarkModalTitle.textContent = '新建书签';
    els.bmId.value = '';
    els.bmTitle.value = tab && tab.url ? tab.title || extractDomainLabel(tab.url) : '';
    els.bmUrl.value = tab && tab.url ? tab.url : '';
    els.bmFolder.value = defaultFolder || '常用';
    if (els.bmOpenContainer) els.bmOpenContainer.checked = Boolean(tab && tab.containerId);
  }
  els.bookmarkModal.classList.remove('hidden');
  els.bmTitle.focus();
}

function closeBookmarkModal() {
  els.bookmarkModal.classList.add('hidden');
}

let folderModalMode = 'create'; // 'create' | 'rename'
let folderRenameTarget = '';

function openFolderModal(mode = 'create', oldName = '') {
  folderModalMode = mode;
  folderRenameTarget = oldName;
  const prefs = readBookmarkIcon(oldName);
  const short = $('bm-short'), tone = $('bm-tone');
  short.value = prefs.short || '';
  tone.value = prefs.tone || '';
  const preview = () => paintBookmarkIcon($('bm-preview'), els.folderNameInput.value.trim(), {short:short.value, tone:tone.value});
  short.oninput = tone.onchange = els.folderNameInput.oninput = preview;
  els.folderModalTitle.textContent = mode === 'rename' ? `编辑分组「${oldName}」` : '新建书签分组';
  els.folderNameInput.value = mode === 'rename' ? oldName : '';
  $('bm-icon-fields').classList.toggle('hidden', !['create','rename'].includes(folderModalMode));
  els.folderModal.classList.remove('hidden');
  preview();
  els.folderNameInput.focus();
  els.folderNameInput.select();
}

function closeFolderModal() {
  els.folderModal.classList.add('hidden');
}

// ==================== 模态框与密码生成器 ====================
function openAccountModal(account = null) {
  const tab = getActiveTab();
  els.accPassword.type = 'password';
  els.btnTogglePwVis.textContent = '显示';
  if (account) {
    els.accountModalTitle.textContent = '编辑账号';
    els.accId.value = account.id;
    els.accTitle.value = account.title || '';
    els.accUrl.value = account.url || '';
    els.accUsername.value = account.username || '';
    const cat = account.category || '默认';
    if (!Array.from(els.accCategory.options).some((opt) => opt.value === cat)) {
      const opt = document.createElement('option');
      opt.value = cat;
      opt.textContent = cat;
      els.accCategory.appendChild(opt);
    }
    els.accCategory.value = cat;
    els.accPassword.value = account.password || '';
    if (els.accTotp) els.accTotp.value = account.totpSecret || '';
    if ($('acc-totp-period')) $('acc-totp-period').value = String(account.totpPeriod || 30);
    if ($('acc-totp-algo')) $('acc-totp-algo').value = account.totpAlgorithm || 'SHA1';
    if ($('acc-totp-digits')) $('acc-totp-digits').value = String(account.totpDigits || 6);
    els.accNotes.value = account.notes || '';
  } else {
    els.accountModalTitle.textContent = '新增账号';
    els.accId.value = '';
    els.accTitle.value = tab && tab.url ? tab.title || extractDomainLabel(tab.url) : '';
    els.accUrl.value = tab && tab.url ? tab.url : '';
    els.accUsername.value = '';
    els.accCategory.value = '默认';
    els.accPassword.value = '';
    if (els.accTotp) els.accTotp.value = '';
    if ($('acc-totp-period')) $('acc-totp-period').value = '30';
    if ($('acc-totp-algo')) $('acc-totp-algo').value = 'SHA1';
    if ($('acc-totp-digits')) $('acc-totp-digits').value = '6';
    els.accNotes.value = '';
  }
  hideSitePopover();
  els.accountModal.classList.remove('hidden');
  els.accTitle.focus();
}

function closeAccountModal() {
  els.accountModal.classList.add('hidden');
}

function generateStrongPassword(length = 16) {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%^&*_-+=';
  const arr = new Uint32Array(length);
  crypto.getRandomValues(arr);
  let out = '';
  for (let i = 0; i < length; i++) {
    out += chars[arr[i] % chars.length];
  }
  return out;
}

const ORBIT_THEMES = {
  blackgold: { name: '黑金', isLight: false },
  pearl: { name: '珍珠白', isLight: true },
  ocean: { name: '深海蓝', isLight: false },
  jade: { name: '墨玉绿', isLight: false },
  purewhite: { name: '纯粹白', isLight: true },
  pureblack: { name: '纯粹黑', isLight: false }
};

function normalizeThemeKey(theme) {
  if (theme === 'dark') return 'blackgold';
  if (theme === 'light') return 'pearl';
  return ORBIT_THEMES[theme] ? theme : 'blackgold';
}

function applyTheme(theme) {
  const mode = normalizeThemeKey(theme);
  const meta = ORBIT_THEMES[mode];
  document.documentElement.setAttribute('data-theme', mode);
  try {
    window.localStorage.setItem('orbit-theme', mode);
  } catch {}
  if (els.settingTheme) els.settingTheme.value = mode;
  if (els.themePalettePopover) {
    els.themePalettePopover.querySelectorAll('[data-theme-pick]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.themePick === mode);
    });
  }
  document.querySelectorAll('#settings-theme-swatches [data-setting-theme-pick]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.settingThemePick === mode);
  });
  if (els.themeIconSvg) {
    els.themeIconSvg.innerHTML = meta.isLight
      ? '<path d="M15.5 11.8A5.8 5.8 0 0 1 8.2 4.5A6 6 0 1 0 15.5 11.8Z" stroke="currentColor" stroke-width="1.55" stroke-linejoin="round"/>'
      : '<circle cx="10" cy="10" r="3.6" stroke="currentColor" stroke-width="1.55"/><path d="M10 2.8V4.4M10 15.6V17.2M2.8 10H4.4M15.6 10H17.2M4.9 4.9L6 6M14 14L15.1 15.1M15.1 4.9L14 6M6 14L4.9 15.1" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>';
  }
  return mode;
}

function toggleThemePalette(anchorEl) {
  const pop = els.themePalettePopover;
  if (!pop || !anchorEl) return;
  const isHidden = pop.classList.contains('hidden');
  closeAllPopovers();
  if (!isHidden) return;
  const rect = anchorEl.getBoundingClientRect();
  const popW = 296;
  const popH = 224;
  let left = rect.left;
  let top = rect.bottom + 8;
  if (left + popW > window.innerWidth - 12) left = Math.max(12, window.innerWidth - popW - 12);
  if (top + popH > window.innerHeight - 12) top = Math.max(12, rect.top - popH - 8);
  pop.style.left = `${Math.round(left)}px`;
  pop.style.top = `${Math.round(top)}px`;
  pop.classList.remove('hidden');
}

function hideThemePalette() {
  if (els.themePalettePopover) els.themePalettePopover.classList.add('hidden');
}

// 首页内嵌命令中心下拉状态
let cmdDropdownItems = [];
let cmdDropdownIdx = 0;

function hideOrbitCmdDropdown() {
  if (els.orbitCmdDropdown) els.orbitCmdDropdown.classList.add('hidden');
  cmdDropdownItems = [];
  cmdDropdownIdx = 0;
}

function buildOrbitCmdItems(rawQuery) {
  const q = String(rawQuery || '').trim().toLowerCase();
  const items = [];
  const ob = state.opsBoard || {};

  if (q && window.VaultInstantTools) {
    for (const r of window.VaultInstantTools.evaluateInstantQuery(rawQuery)) {
      items.push({
        badge: r.badge,
        kind: 'tool',
        title: r.title,
        sub: r.sub,
        run: async () => {
          await api.copyText(r.copyValue);
          showToast(`已复制：${r.copyValue}`, 'success');
        }
      });
    }
  }

  for (const op of ob.items || []) {
    if (!q || `${op.title} ${op.url} ${op.group || ''} ${op.note || ''}`.toLowerCase().includes(q)) {
      items.push({
        badge: '站点',
        kind: 'site',
        title: op.title,
        sub: extractDomainLabel(op.url) || op.url,
        run: () => openBookmarkSmart(op.url)
      });
    }
    if (items.length >= 10) break;
  }

  for (const sn of ob.snippets || []) {
    if (!q || `${sn.title} ${sn.category || ''} ${sn.content}`.toLowerCase().includes(q)) {
      items.push({
        badge: '脚本',
        kind: 'script',
        title: sn.title,
        sub: sn.content.replace(/\s+/g, ' ').slice(0, 62),
        run: async () => {
          await api.copyText(sn.content);
          showToast(`已复制脚本：${sn.title}`, 'success');
        }
      });
    }
    if (items.length >= 14) break;
  }

  for (const td of ob.todos || []) {
    if (q && td.text.toLowerCase().includes(q)) {
      items.push({
        badge: '待办',
        kind: 'todo',
        title: td.text,
        sub: td.done ? '已完成 · 点击取消勾选' : '待处理 · 点击标记完成',
        run: async () => {
          await api.toggleOpsTodo(td.id);
          await refreshOpsBoard();
        }
      });
    }
  }

  for (const kb of ob.kbEntries || []) {
    if (q && `${kb.title} ${kb.category || ''} ${kb.content || ''}`.toLowerCase().includes(q)) {
      items.push({
        badge: kb.type === 'manual' ? '手册' : 'FAQ',
        kind: 'script',
        title: kb.title,
        sub: `${kb.category || ''} · ${(kb.content || '').replace(/\s+/g, ' ').slice(0, 48)}`,
        run: () => openKbModal(kb.id)
      });
    }
  }

  for (const ct of ob.contacts || []) {
    if (q && `${ct.org} ${ct.name || ''} ${ct.phone} ${ct.group || ''} ${ct.note || ''}`.toLowerCase().includes(q)) {
      items.push({
        badge: '电话',
        kind: 'tool',
        title: `${ct.org}${ct.name ? ` · ${ct.name}` : ''}`,
        sub: `${ct.phone}${ct.note ? ` · ${ct.note}` : ''}（回车复制）`,
        run: async () => {
          await api.copyText(ct.phone);
          showToast(`已复制 ${ct.org} 电话：${ct.phone}`, 'success');
        }
      });
    }
  }

  if (q) {
    items.push({
      badge: '工具',
      kind: 'tool',
      title: `前往或搜索 “${rawQuery.trim()}”`,
      sub: '按 Enter 访问网址或使用搜索引擎',
      run: () => navigateActiveTab(rawQuery.trim())
    });
  }
  return items.slice(0, 12);
}

function renderOrbitCmdDropdown(rawQuery) {
  if (!els.orbitCmdDropdown) return;
  cmdDropdownItems = buildOrbitCmdItems(rawQuery);
  cmdDropdownIdx = 0;
  if (cmdDropdownItems.length === 0) {
    hideOrbitCmdDropdown();
    return;
  }
  els.orbitCmdDropdown.innerHTML = '';
  cmdDropdownItems.forEach((item, idx) => {
    const row = document.createElement('div');
    row.className = `orbit-cmd-item ${idx === cmdDropdownIdx ? 'selected' : ''}`;
    row.innerHTML = `
      <span class="orbit-cmd-badge ${item.kind}">${escapeHtml(item.badge)}</span>
      <div class="orbit-cmd-item-main">
        <div class="orbit-cmd-item-title">${escapeHtml(item.title)}</div>
        <div class="orbit-cmd-item-sub">${escapeHtml(item.sub)}</div>
      </div>
      <span class="orbit-cmd-enter">↵</span>
    `;
    row.addEventListener('mousedown', (e) => {
      e.preventDefault();
      hideOrbitCmdDropdown();
      item.run();
    });
    row.addEventListener('mouseenter', () => {
      cmdDropdownIdx = idx;
      els.orbitCmdDropdown.querySelectorAll('.orbit-cmd-item').forEach((n, i) => {
        n.classList.toggle('selected', i === idx);
      });
    });
    els.orbitCmdDropdown.appendChild(row);
  });
  els.orbitCmdDropdown.classList.remove('hidden');
}

function switchSettingsTab(tabName = 'general') {
  document.querySelectorAll('.settings-nav-item[data-settings-tab]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.settingsTab === tabName);
  });
  ['general', 'workspace', 'browsing', 'security', 'backup', 'team', 'shortcuts'].forEach((name) => {
    const pane = $(`settings-pane-${name}`);
    if (pane) pane.classList.toggle('hidden', name !== tabName);
  });
  if (tabName === 'team') {
    refreshTeamPanel().catch(() => {});
  } else if (tabName === 'general') {
    refreshDefaultBrowserStatus().catch(() => {});
  } else if (tabName === 'browsing') {
    refreshDownloadDirSettingUI().catch(() => {});
  }
}

// ==================== 团队协作与硬件设备授权面板 ====================
function renderTeamStatusUI(payload) {
  if (!payload) return;
  const auth = payload.teamAuth || {};
  const grace = payload.offlineGrace || {};
  const idEl = $('team-device-id');
  if (idEl) idEl.textContent = payload.deviceId || 'ORB-UNKNOWN';
  const lockIdEl = $('team-lock-device-id');
  if (lockIdEl) lockIdEl.textContent = payload.deviceId || 'ORB-UNKNOWN';

  const urlInput = $('team-server-url');
  if (urlInput) {
    if (document.activeElement !== urlInput) urlInput.value = auth.serverUrl || '';
    urlInput.disabled = Boolean(auth.bundledLocked);
  }
  const nameInput = $('team-member-name');
  if (nameInput && document.activeElement !== nameInput) nameInput.value = auth.memberName || '';
  const prevMemberName = state.teamMemberName || '';
  state.teamMemberName = String(auth.memberName || '').trim();
  if (state.teamMemberName !== prevMemberName) {
    try { updateOffWorkCountdownUI(); } catch {}
  }
  const lockNameInput = $('team-lock-member-name');
  if (lockNameInput && !lockNameInput.value && auth.memberName) lockNameInput.value = auth.memberName;
  const reqChk = $('team-require-auth');
  if (reqChk) {
    reqChk.checked = Boolean(auth.requireAuth);
    reqChk.disabled = Boolean(auth.bundledLocked);
  }
  const adminInput = $('team-admin-token');
  if (adminInput && document.activeElement !== adminInput) {
    adminInput.placeholder = auth.hasAdminToken
      ? '已加密保存管理员密钥（留空保持不变，输入新值可更新）'
      : '粘贴服务器 data/config.json 中的 adminToken';
  }
  const patchVerEl = $('team-patch-ver-label');
  if (patchVerEl && payload.appVersion) {
    patchVerEl.textContent = `当前版本：v${payload.appVersion}`;
  }

  const pill = $('team-status-pill');
  const meta = $('team-sync-meta');
  const isReviewer = Boolean(auth.hasAdminToken || auth.role === 'subadmin' || auth.role === 'admin');
  const roleLabel = auth.hasAdminToken || auth.role === 'admin'
    ? '超级管理员'
    : auth.role === 'subadmin'
      ? '二级管理员'
      : '团队成员';

  const pendingCard = $('team-pending-card');
  if (pendingCard) {
    pendingCard.classList.toggle('hidden', !auth.serverUrl || !isReviewer);
  }
  const adminDetails = $('team-admin-console-details');
  if (adminDetails && auth.hasAdminToken && !adminDetails.dataset.userToggled) {
    adminDetails.open = true;
  }
  const reqAuthBtn = $('btn-team-request-auth');
  if (reqAuthBtn) {
    reqAuthBtn.classList.toggle('hidden', auth.status === 'approved');
  }

  if (pill) {
    pill.className = 'team-status-pill';
    if (!auth.serverUrl) {
      pill.classList.add('standalone');
      pill.textContent = '单机模式';
    } else if (auth.status === 'approved') {
      if (payload.mode === 'offline-grace') {
        pill.classList.add('grace');
        pill.textContent = `离线宽限 · 剩 ${grace.remainingDays || 1} 天`;
      } else {
        pill.classList.add('approved');
        pill.textContent = `已授权 · ${roleLabel}`;
      }
    } else if (auth.status === 'revoked') {
      pill.classList.add('revoked');
      pill.textContent = '已吊销';
    } else {
      pill.classList.add('pending');
      pill.textContent = '待管理员审批';
    }
  }
  if (meta) {
    if (!auth.serverUrl) {
      meta.textContent = '未连接团队服务器';
    } else if (auth.lastSyncAt) {
      const dt = new Date(auth.lastSyncAt).toLocaleString('zh-CN', { hour12: false });
      meta.textContent = `已同步 v${auth.lastDataVersion || 0} · ${dt}`;
    } else {
      meta.textContent = `服务器：${auth.serverUrl}`;
    }
  }
}

async function refreshTeamPanel() {
  if (!api.getTeamStatus) return;
  const status = await api.getTeamStatus();
  renderTeamStatusUI(status);
  if (status && status.teamAuth && status.teamAuth.serverUrl) {
    if (typeof window.__orbitLoadTeamLogs === 'function') window.__orbitLoadTeamLogs();
    if (
      (status.teamAuth.hasAdminToken || status.teamAuth.role === 'subadmin' || status.teamAuth.role === 'admin') &&
      typeof window.__orbitLoadTeamPending === 'function'
    ) {
      window.__orbitLoadTeamPending();
    }
    if (api.checkTeamPatch && typeof window.__orbitRenderPatchStatus === 'function') {
      api.checkTeamPatch().then((res) => window.__orbitRenderPatchStatus(res)).catch(() => {});
    }
  }
  return status;
}

function showTeamAuthLockOverlay(statusPayload, customMsg = '') {
  const overlay = $('team-auth-lock-overlay');
  if (!overlay) return;
  renderTeamStatusUI(statusPayload);
  const msgEl = $('team-lock-status-msg');
  if (msgEl) msgEl.textContent = customMsg || (statusPayload && statusPayload.error) || '';
  overlay.classList.remove('hidden');
}

function hideTeamAuthLockOverlay() {
  const overlay = $('team-auth-lock-overlay');
  if (overlay) overlay.classList.add('hidden');
}

async function loadTeamAdminDevices() {
  const listEl = $('team-devices-list');
  if (!listEl) return;
  const adminToken = ($('team-admin-token')?.value || '').trim();
  const serverUrl = ($('team-server-url')?.value || '').trim();
  listEl.innerHTML = '<div class="empty-state" style="padding:12px;">正在拉取团队设备列表...</div>';
  try {
    if (serverUrl || adminToken) await api.saveTeamConfig({ serverUrl, adminToken });
    const res = await api.adminListTeamDevices();
    const devices = Array.isArray(res.devices) ? res.devices : [];
    if (devices.length === 0) {
      listEl.innerHTML = '<div class="empty-state" style="padding:12px;">暂无成员设备申请记录</div>';
      return;
    }
    const statusMap = { approved: '已授权', pending: '待审批', revoked: '已吊销' };
    listEl.innerHTML = '';
    for (const d of devices) {
      const row = document.createElement('div');
      row.className = 'team-device-row';
      const stCls = d.status === 'approved' ? 'approved' : d.status === 'revoked' ? 'revoked' : 'pending';
      row.innerHTML = `
        <div class="team-device-info">
          <strong>${escapeHtml(d.memberName || '未命名成员')} <span class="team-status-pill ${stCls}" style="margin-left:6px;padding:1px 7px;font-size:10.5px;">${statusMap[d.status] || d.status}</span>${d.role === 'subadmin' ? '<span class="team-status-pill grace" style="margin-left:5px;padding:1px 7px;font-size:10.5px;">二级管理员</span>' : ''}</strong>
          <span>${escapeHtml(d.deviceId)} · ${escapeHtml(d.hostname || '')}</span>
        </div>
        <div class="team-device-btns"></div>
      `;
      const btns = row.querySelector('.team-device-btns');
      if (d.status !== 'approved') {
        const bApp = document.createElement('button');
        bApp.type = 'button';
        bApp.className = 'btn-primary';
        bApp.style.padding = '4px 10px';
        bApp.style.fontSize = '12px';
        bApp.textContent = '批准';
        bApp.addEventListener('click', async () => {
          try {
            await api.adminApproveTeamDevice({ deviceId: d.deviceId, memberName: d.memberName });
            showToast(`已批准 ${d.memberName || d.deviceId}`, 'success');
            await loadTeamAdminDevices();
          } catch (err) {
            showToast(err.message || '批准失败', 'error');
          }
        });
        btns.appendChild(bApp);
      }
      if (d.status === 'approved') {
        const isSub = d.role === 'subadmin';
        const bRole = document.createElement('button');
        bRole.type = 'button';
        bRole.className = 'btn-ghost-sm';
        bRole.textContent = isSub ? '取消二级管理' : '设为二级管理';
        bRole.addEventListener('click', async () => {
          try {
            const res = await api.adminSetTeamDeviceRole({
              deviceId: d.deviceId,
              role: isSub ? 'member' : 'subadmin'
            });
            showToast(res.message || '角色已更新', 'success');
            await loadTeamAdminDevices();
          } catch (err) {
            showToast(err.message || '设置失败', 'error');
          }
        });
        btns.appendChild(bRole);

        const bRev = document.createElement('button');
        bRev.type = 'button';
        bRev.className = 'btn-ghost-sm';
        bRev.textContent = '吊销并擦除';
        bRev.addEventListener('click', async () => {
          try {
            await api.adminRevokeTeamDevice({ deviceId: d.deviceId, reason: '管理员吊销' });
            showToast(`已吊销 ${d.memberName || d.deviceId} 的授权`, 'success');
            await loadTeamAdminDevices();
          } catch (err) {
            showToast(err.message || '吊销失败', 'error');
          }
        });
        btns.appendChild(bRev);
      }
      const bDel = document.createElement('button');
      bDel.type = 'button';
      bDel.className = 'btn-ghost-sm';
      bDel.textContent = '删除';
      bDel.addEventListener('click', async () => {
        try {
          await api.adminDeleteTeamDevice({ deviceId: d.deviceId });
          showToast('已删除设备记录', 'success');
          await loadTeamAdminDevices();
        } catch (err) {
          showToast(err.message || '删除失败', 'error');
        }
      });
      btns.appendChild(bDel);
      listEl.appendChild(row);
    }
  } catch (err) {
    listEl.innerHTML = `<div class="empty-state" style="padding:12px;color:#ef4444;">${escapeHtml(err.message || '加载失败')}</div>`;
  }
}

function switchTeamSubTab(tabName = 'sync') {
  document.querySelectorAll('.team-subtab[data-team-subtab]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.teamSubtab === tabName);
  });
  ['sync', 'audit', 'publish', 'members'].forEach((name) => {
    const pane = $(`team-subpane-${name}`);
    if (pane) pane.classList.toggle('hidden', name !== tabName);
  });
  if (tabName === 'audit') {
    if (typeof window.__orbitLoadTeamLogs === 'function') window.__orbitLoadTeamLogs();
    if (typeof window.__orbitLoadTeamPending === 'function') window.__orbitLoadTeamPending();
  } else if (tabName === 'publish') {
    if (api.checkTeamPatch && typeof window.__orbitRenderPatchStatus === 'function') {
      api.checkTeamPatch().then((res) => window.__orbitRenderPatchStatus(res)).catch(() => {});
    }
  } else if (tabName === 'members') {
    if (typeof window.__orbitLoadTeamCodes === 'function') window.__orbitLoadTeamCodes();
    if (typeof loadTeamAdminDevices === 'function') loadTeamAdminDevices();
  }
}

function bindTeamEvents() {
  $('team-subtabs')?.addEventListener('click', (e) => {
    const btn = e.target.closest('.team-subtab[data-team-subtab]');
    if (!btn) return;
    switchTeamSubTab(btn.dataset.teamSubtab || 'sync');
  });
  const copyId = async () => {
    const id = ($('team-device-id')?.textContent || $('team-lock-device-id')?.textContent || '').trim();
    if (!id) return;
    await api.copyText(id);
    showToast(`已复制本机设备码：${id}`, 'success');
  };
  $('btn-team-copy-id')?.addEventListener('click', copyId);
  $('btn-team-lock-copy')?.addEventListener('click', copyId);

  $('btn-team-save-cfg')?.addEventListener('click', async () => {
    try {
      const status = await api.saveTeamConfig({
        serverUrl: $('team-server-url')?.value || '',
        memberName: $('team-member-name')?.value || '',
        requireAuth: Boolean($('team-require-auth')?.checked),
        adminToken: $('team-admin-token')?.value || ''
      });
      renderTeamStatusUI(status);
      showToast('团队配置已保存', 'success');
    } catch (err) {
      showToast(err.message || '保存配置失败', 'error');
    }
  });

  $('btn-team-request-auth')?.addEventListener('click', async () => {
    try {
      const res = await api.requestTeamAuth({
        serverUrl: $('team-server-url')?.value || '',
        memberName: $('team-member-name')?.value || ''
      });
      renderTeamStatusUI(res);
      showToast(res.message || '授权申请已提交，请联系管理员批准', 'success');
    } catch (err) {
      showToast(err.message || '提交授权申请失败', 'error');
    }
  });

  $('btn-team-verify-sync')?.addEventListener('click', async () => {
    try {
      await api.saveTeamConfig({
        serverUrl: $('team-server-url')?.value || '',
        memberName: $('team-member-name')?.value || '',
        requireAuth: Boolean($('team-require-auth')?.checked),
        adminToken: $('team-admin-token')?.value || ''
      });
      const verify = await api.verifyTeamAuth();
      renderTeamStatusUI(verify);
      if (!verify.ok) {
        showToast(verify.error || '设备尚未通过授权', 'error');
        return;
      }
      if (verify.mode === 'offline-grace') {
        showToast(verify.message || '当前处于 7 天离线宽限模式', 'success');
        return;
      }
      const sync = await api.syncTeamNow();
      if (sync.status) renderTeamStatusUI(sync.status);
      if (sync.empty) {
        showToast(sync.message || '云端暂无已发布的团队资料', 'success');
      } else {
        await refreshOpsBoard();
        const msg = `已同步团队共享资料 v${sync.version}（文档 ${sync.stats.items} · 脚本 ${sync.stats.snippets} · 电话 ${sync.stats.contacts} · 手册 ${sync.stats.kbEntries}）`;
        showToast(msg, 'success');
        addOrbitNotification({
          dedupKey: `data-v${sync.version}`,
          category: 'update',
          title: `团队共享资料已更新至 v${sync.version}`,
          body: msg,
          actionLabel: '查看日志',
          actionType: 'open-team-settings'
        });
      }
      syncTeamAnnouncementsToNotifications().catch(() => {});
    } catch (err) {
      showToast(err.message || '校验或同步失败', 'error');
    }
  });

  $('btn-team-publish')?.addEventListener('click', async () => {
    try {
      await api.saveTeamConfig({
        serverUrl: $('team-server-url')?.value || '',
        adminToken: $('team-admin-token')?.value || ''
      });
      const note = $('team-publish-note')?.value || '';
      const res = await api.adminPublishTeamData({ note });
      showToast(
        `已发布工作空间 v${res.version} 到团队（文档 ${res.counts.items} · 脚本 ${res.counts.snippets} · 电话 ${res.counts.contacts} · 手册 ${res.counts.kbEntries}）`,
        'success'
      );
      if ($('team-publish-note')) $('team-publish-note').value = '';
      await refreshTeamPanel();
    } catch (err) {
      showToast(err.message || '发布失败，请检查服务器地址与管理员密钥', 'error');
    }
  });

  $('btn-team-load-devices')?.addEventListener('click', () => loadTeamAdminDevices());

  const openQuickShareModal = async () => {
    const modal = $('quick-share-modal');
    if (!modal) return;
    const st = api.getTeamStatus ? await api.getTeamStatus().catch(() => null) : null;
    const auth = (st && st.teamAuth) || {};
    if (!auth.serverUrl) {
      showToast('尚未连接团队服务器，请先在「设置 → 团队协作」配置', 'info');
      openSettingsModal('team');
      return;
    }
    const ob = state.opsBoard || {};
    const summaryEl = $('quick-share-summary');
    if (summaryEl) {
      const stats = [
        { label: '在线文档', val: (ob.items || []).length },
        { label: '常用脚本', val: (ob.snippets || []).length },
        { label: '单位电话', val: (ob.contacts || []).length },
        { label: '操作手册', val: (ob.kbEntries || []).length },
        { label: '版本记录', val: (ob.releases || []).length },
        { label: '服务器台账', val: (ob.servers || []).length }
      ];
      summaryEl.innerHTML = stats
        .map((s) => `<div class="quick-share-stat"><strong>${s.val}</strong><span>${s.label}</span></div>`)
        .join('');
    }
    const isSuperAdmin = Boolean(auth.hasAdminToken || auth.role === 'admin');
    $('btn-quick-share-publish')?.classList.toggle('hidden', !isSuperAdmin);
    $('btn-quick-share-submit')?.classList.toggle('hidden', isSuperAdmin);
    if ($('quick-share-note')) $('quick-share-note').value = '';
    modal.classList.remove('hidden');
    setTimeout(() => $('quick-share-note')?.focus(), 60);
  };

  $('btn-home-share-sync')?.addEventListener('click', openQuickShareModal);
  $('btn-close-quick-share')?.addEventListener('click', () => $('quick-share-modal')?.classList.add('hidden'));
  $('quick-share-modal')?.addEventListener('click', (e) => {
    if (e.target === $('quick-share-modal')) $('quick-share-modal')?.classList.add('hidden');
  });

  $('btn-quick-share-pull')?.addEventListener('click', async () => {
    const btn = $('btn-quick-share-pull');
    if (btn) {
      btn.disabled = true;
      btn.textContent = '拉取中...';
    }
    try {
      const sync = await api.syncTeamNow();
      if (sync.empty) {
        showToast(sync.message || '云端暂无团队资料', 'info');
      } else {
        await refreshOpsBoard();
        markOpsShareClean();
        showToast(`已拉取团队最新共享资料 v${sync.version}`, 'success');
        $('quick-share-modal')?.classList.add('hidden');
      }
    } catch (err) {
      showToast(err.message || '拉取失败', 'error');
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = '从云端拉取最新';
      }
    }
  });

  $('btn-quick-share-submit')?.addEventListener('click', async () => {
    const btn = $('btn-quick-share-submit');
    if (btn) {
      btn.disabled = true;
      btn.textContent = '正在提交...';
    }
    try {
      const note = ($('quick-share-note')?.value || '').trim();
      const res = await api.contributeTeamData({ note });
      markOpsShareClean();
      $('quick-share-modal')?.classList.add('hidden');
      showToast(res.message || '已提交共享变更，等待管理员或二级管理员审批', 'success');
      addOrbitNotification({
        category: 'approval',
        title: '已提交共享变更待审批',
        body: res.message || (note ? `变更说明：${note}` : '已提交给管理员或二级管理员审批'),
        actionLabel: '查看进度',
        actionType: 'open-team-settings'
      });
    } catch (err) {
      showToast(err.message || '提交共享变更失败', 'error');
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = '提交给管理员审批';
      }
    }
  });

  $('btn-quick-share-publish')?.addEventListener('click', async () => {
    const btn = $('btn-quick-share-publish');
    if (btn) {
      btn.disabled = true;
      btn.textContent = '正在发布...';
    }
    try {
      const note = ($('quick-share-note')?.value || '').trim();
      const res = await api.adminPublishTeamData({ note });
      markOpsShareClean();
      $('quick-share-modal')?.classList.add('hidden');
      showToast(`已发布团队共享资料 v${res.version}，全员将自动同步`, 'success');
      if (typeof window.__orbitLoadTeamLogs === 'function') window.__orbitLoadTeamLogs();
    } catch (err) {
      showToast(err.message || '发布失败', 'error');
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = '直接发布同步全员';
      }
    }
  });

  $('quick-share-note')?.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const pubBtn = $('btn-quick-share-publish');
    if (pubBtn && !pubBtn.classList.contains('hidden')) pubBtn.click();
    else $('btn-quick-share-submit')?.click();
  });

  // 成员：提交共享变更给管理员审批
  $('btn-team-contribute')?.addEventListener('click', async () => {
    const btn = $('btn-team-contribute');
    if (btn) {
      btn.disabled = true;
      btn.textContent = '正在提交...';
    }
    try {
      const note = ($('team-contrib-note')?.value || '').trim();
      const res = await api.contributeTeamData({ note });
      showToast(res.message || '已提交变更，等待管理员审批', 'success');
      addOrbitNotification({
        category: 'approval',
        title: '已提交共享变更待审批',
        body: res.message || (note ? `变更说明：${note}` : '已提交给管理员或二级管理员审批'),
        actionLabel: '查看进度',
        actionType: 'open-team-settings'
      });
      if ($('team-contrib-note')) $('team-contrib-note').value = '';
      loadTeamSyncLogs();
    } catch (err) {
      showToast(err.message || '提交变更失败', 'error');
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = '提交我的变更给管理员审批';
      }
    }
  });

  // 全员只读：同步审计日志（不可编辑/删除）
  const loadTeamSyncLogs = async () => {
    const listEl = $('team-sync-logs-list');
    if (!listEl || !api.getTeamSyncLogs) return;
    listEl.innerHTML = '<div class="empty-state" style="padding:10px;">正在加载同步记录...</div>';
    try {
      const res = await api.getTeamSyncLogs();
      const logs = Array.isArray(res.logs) ? res.logs : [];
      if (logs.length === 0) {
        listEl.innerHTML = '<div class="empty-state" style="padding:10px;">暂无同步记录</div>';
        return;
      }
      const roleLabels = { admin: '超管', subadmin: '二级管理', member: '成员' };
      listEl.innerHTML = '';
      for (const lg of logs) {
        const row = document.createElement('div');
        row.className = 'team-device-row';
        const dt = lg.time ? new Date(lg.time).toLocaleString('zh-CN', { hour12: false }) : '';
        const roleTag = roleLabels[lg.role] || '成员';
        const cls = lg.action === 'approve' || lg.action === 'publish' ? 'approved' : lg.action === 'reject' ? 'revoked' : 'pending';
        row.innerHTML = `
          <div class="team-device-info">
            <strong>${escapeHtml(lg.summary || '')} <span class="team-status-pill ${cls}" style="margin-left:5px;padding:1px 6px;font-size:10px;">${escapeHtml(roleTag)}</span></strong>
            <span>${escapeHtml(lg.actor || '')} · ${escapeHtml(dt)}${lg.note ? ` · 备注：${escapeHtml(lg.note)}` : ''}</span>
          </div>
        `;
        listEl.appendChild(row);
      }
    } catch (err) {
      listEl.innerHTML = `<div class="empty-state" style="padding:10px;color:#ef4444;">${escapeHtml(err.message || '加载失败')}</div>`;
    }
  };
  $('btn-team-load-logs')?.addEventListener('click', loadTeamSyncLogs);
  window.__orbitLoadTeamLogs = loadTeamSyncLogs;

  // 超级管理员 & 二级管理员：待审批变更队列
  const loadTeamPendingChanges = async () => {
    const listEl = $('team-pending-list');
    if (!listEl || !api.listTeamPendingChanges) return;
    listEl.innerHTML = '<div class="empty-state" style="padding:10px;">正在检查待审批变更...</div>';
    try {
      const res = await api.listTeamPendingChanges();
      const changes = Array.isArray(res.changes) ? res.changes : [];
      const pendingBadge = $('team-pending-badge');
      if (pendingBadge) {
        pendingBadge.textContent = String(changes.length);
        pendingBadge.classList.toggle('hidden', changes.length === 0);
      }
      if (changes.length === 0) {
        listEl.innerHTML = '<div class="empty-state" style="padding:10px;">暂无待审批的成员共享变更</div>';
        return;
      }
      listEl.innerHTML = '';
      for (const ch of changes) {
        const row = document.createElement('div');
        row.className = 'team-device-row';
        const dt = ch.submittedAt ? new Date(ch.submittedAt).toLocaleString('zh-CN', { hour12: false }) : '';
        row.innerHTML = `
          <div class="team-device-info">
            <strong>${escapeHtml(ch.submittedBy || '成员')} <span class="team-status-pill grace" style="margin-left:5px;padding:1px 7px;font-size:10.5px;">${escapeHtml(ch.summary || '有变更')}</span></strong>
            <span>${escapeHtml(dt)}${ch.note ? ` · 说明：${escapeHtml(ch.note)}` : ''}</span>
          </div>
          <div class="team-device-btns"></div>
        `;
        const btns = row.querySelector('.team-device-btns');
        const bOk = document.createElement('button');
        bOk.type = 'button';
        bOk.className = 'btn-primary';
        bOk.style.padding = '4px 10px';
        bOk.style.fontSize = '12px';
        bOk.textContent = '批准并同步';
        bOk.addEventListener('click', async () => {
          try {
            const r = await api.approveTeamPendingChange({ changeId: ch.id });
            showToast(r.message || '已批准并发布', 'success');
            await loadTeamPendingChanges();
            await loadTeamSyncLogs();
            const sync = await api.syncTeamNow().catch(() => null);
            if (sync && sync.ok && !sync.empty) {
              await refreshOpsBoard();
            }
          } catch (err) {
            showToast(err.message || '批准失败', 'error');
          }
        });
        const bRej = document.createElement('button');
        bRej.type = 'button';
        bRej.className = 'btn-ghost-sm';
        bRej.textContent = '驳回';
        bRej.addEventListener('click', async () => {
          try {
            await api.rejectTeamPendingChange({ changeId: ch.id, reason: '管理员驳回' });
            showToast('已驳回该变更申请', 'success');
            await loadTeamPendingChanges();
            await loadTeamSyncLogs();
          } catch (err) {
            showToast(err.message || '驳回失败', 'error');
          }
        });
        btns.appendChild(bOk);
        btns.appendChild(bRej);
        listEl.appendChild(row);
      }
    } catch (err) {
      listEl.innerHTML = `<div class="empty-state" style="padding:10px;color:var(--text-muted);">${escapeHtml(err.message || '仅管理员或二级管理员可查看审批队列')}</div>`;
    }
  };
  $('btn-team-load-pending')?.addEventListener('click', loadTeamPendingChanges);
  window.__orbitLoadTeamPending = loadTeamPendingChanges;

  // 管理员：激活码生成与列表管理
  const loadTeamAdminCodes = async () => {
    const listEl = $('team-codes-list');
    if (!listEl) return;
    const adminToken = ($('team-admin-token')?.value || '').trim();
    const serverUrl = ($('team-server-url')?.value || '').trim();
    if (serverUrl || adminToken) {
      await api.saveTeamConfig({ serverUrl, adminToken });
    }
    listEl.innerHTML = '<div class="empty-state" style="padding:10px;">正在加载激活码列表...</div>';
    try {
      const res = await api.adminListTeamCodes();
      const codes = Array.isArray(res.codes) ? res.codes : [];
      if (codes.length === 0) {
        listEl.innerHTML = '<div class="empty-state" style="padding:10px;">暂无激活码，点击上方「生成一次性激活码」创建。</div>';
        return;
      }
      listEl.innerHTML = '';
      for (const c of codes) {
        const row = document.createElement('div');
        row.className = 'team-device-row';
        const isUsed = c.status === 'used';
        const stCls = isUsed ? 'standalone' : 'approved';
        const stText = isUsed ? `已绑定 · ${c.usedByName || c.usedByDeviceId}` : '未使用';
        row.innerHTML = `
          <div class="team-device-info">
            <strong style="font-family:'Cascadia Mono',Consolas,monospace;letter-spacing:0.4px;">${escapeHtml(c.code)} <span class="team-status-pill ${stCls}" style="margin-left:6px;padding:1px 7px;font-size:10.5px;">${escapeHtml(stText)}</span></strong>
            <span>${escapeHtml(c.note ? `备注：${c.note}` : '通用一次性激活码')}${isUsed && c.usedByDeviceId ? ` · ${escapeHtml(c.usedByDeviceId)}` : ''}</span>
          </div>
          <div class="team-device-btns"></div>
        `;
        const btns = row.querySelector('.team-device-btns');
        if (!isUsed) {
          const bCopy = document.createElement('button');
          bCopy.type = 'button';
          bCopy.className = 'btn-primary';
          bCopy.style.padding = '4px 10px';
          bCopy.style.fontSize = '12px';
          bCopy.textContent = '复制';
          bCopy.addEventListener('click', async () => {
            await api.copyText(c.code);
            showToast(`已复制激活码：${c.code}`, 'success');
          });
          btns.appendChild(bCopy);
        }
        const bDel = document.createElement('button');
        bDel.type = 'button';
        bDel.className = 'btn-ghost-sm';
        bDel.textContent = isUsed ? '移除记录' : '作废';
        bDel.addEventListener('click', async () => {
          try {
            await api.adminDeleteTeamCode({ code: c.code });
            showToast(isUsed ? '已移除该激活码记录' : '已作废该激活码', 'success');
            await loadTeamAdminCodes();
          } catch (err) {
            showToast(err.message || '操作失败', 'error');
          }
        });
        btns.appendChild(bDel);
        listEl.appendChild(row);
      }
    } catch (err) {
      listEl.innerHTML = `<div class="empty-state" style="padding:10px;color:#ef4444;">${escapeHtml(err.message || '加载失败')}</div>`;
    }
  };

  $('btn-team-load-codes')?.addEventListener('click', () => loadTeamAdminCodes());
  window.__orbitLoadTeamCodes = loadTeamAdminCodes;

  $('btn-team-gen-codes')?.addEventListener('click', async () => {
    try {
      const adminToken = ($('team-admin-token')?.value || '').trim();
      const serverUrl = ($('team-server-url')?.value || '').trim();
      if (serverUrl || adminToken) {
        await api.saveTeamConfig({ serverUrl, adminToken });
      }
      const note = ($('team-code-note')?.value || '').trim();
      const count = Number($('team-code-count')?.value || 1);
      const res = await api.adminCreateTeamCodes({ count, note });
      const created = Array.isArray(res.created) ? res.created : [];
      if (created.length === 1) {
        await api.copyText(created[0].code);
        showToast(`已生成并复制激活码：${created[0].code}`, 'success');
      } else if (created.length > 1) {
        const allText = created.map((x) => (x.note ? `${x.note}：${x.code}` : x.code)).join('\n');
        await api.copyText(allText);
        showToast(`已批量生成 ${created.length} 个激活码并全部复制到剪贴板`, 'success');
      }
      if ($('team-code-note')) $('team-code-note').value = '';
      await loadTeamAdminCodes();
    } catch (err) {
      showToast(err.message || '生成激活码失败，请检查管理员密钥', 'error');
    }
  });

  // 成员端 & 管理员发版历史渲染
  const suggestNextSemver = (v) => {
    const parts = String(v || '1.0.0').split('.').map((n) => parseInt(n, 10) || 0);
    while (parts.length < 3) parts.push(0);
    return `${parts[0]}.${parts[1]}.${parts[2] + 1}`;
  };

  const renderPatchStatus = (res) => {
    const verEl = $('team-patch-ver-label');
    const txtEl = $('team-patch-status-text');
    const btnApply = $('btn-team-apply-patch');
    const logEl = $('team-patch-changelog');
    const pubPill = $('team-publish-ver-pill');
    const histList = $('team-patch-history-list');
    const newVerInput = $('team-patch-new-ver');

    if (verEl && res && res.currentVersion) {
      verEl.textContent = `当前版本：v${res.currentVersion}`;
    }
    if (pubPill && res && res.currentVersion) {
      const remoteV = res.remoteVersion || res.currentVersion;
      pubPill.textContent = `本机 v${res.currentVersion} · 云端 v${remoteV}`;
      if (newVerInput && !newVerInput.value) {
        newVerInput.placeholder = `建议填 ${suggestNextSemver(remoteV)}`;
      }
    }
    if (histList && res && res.ok) {
      const history = Array.isArray(res.history) ? res.history : [];
      if (history.length === 0) {
        histList.innerHTML = '<div class="empty-state" style="padding:10px;">暂无历史发版记录</div>';
      } else {
        histList.innerHTML = '';
        for (const h of history) {
          const row = document.createElement('div');
          row.className = 'team-device-row';
          const dt = h.publishedAt ? new Date(h.publishedAt).toLocaleString('zh-CN', { hour12: false }) : '';
          const kb = Math.max(1, Math.round((h.size || 0) / 1024));
          row.innerHTML = `
            <div class="team-device-info">
              <strong>v${escapeHtml(h.version || '')} <span class="team-status-pill standalone" style="margin-left:5px;padding:1px 6px;font-size:10px;">${kb} KB</span></strong>
              <span>${escapeHtml(h.changelog || '无更新说明')}${dt ? ` · ${escapeHtml(dt)}` : ''}</span>
            </div>
          `;
          histList.appendChild(row);
        }
      }
    }

    if (!res || !res.ok) {
      if (txtEl) txtEl.textContent = (res && res.error) || '检查更新失败';
      if (btnApply) btnApply.classList.add('hidden');
      if (logEl) logEl.classList.add('hidden');
      return;
    }
    if (res.hasUpdate) {
      const kb = Math.max(1, Math.round((res.size || 0) / 1024));
      if (txtEl) txtEl.textContent = `发现新版本 v${res.remoteVersion}（补丁包仅 ${kb} KB）`;
      if (btnApply) btnApply.classList.remove('hidden');
      if (logEl) {
        logEl.textContent = res.changelog ? `更新说明：${res.changelog}` : '包含最新功能优化与修复，更新后自动保留全部个人数据。';
        logEl.classList.remove('hidden');
      }
    } else {
      if (txtEl) txtEl.textContent = res.message || `已是最新版本 (v${res.currentVersion})`;
      if (btnApply) btnApply.classList.add('hidden');
      if (logEl) logEl.classList.add('hidden');
    }
  };

  window.__orbitRenderPatchStatus = renderPatchStatus;
  $('btn-team-refresh-patch-history')?.addEventListener('click', async () => {
    try {
      const res = await api.checkTeamPatch();
      renderPatchStatus(res);
      showToast('已刷新发版记录', 'success');
    } catch (err) {
      showToast(err.message || '刷新失败', 'error');
    }
  });
  $('team-admin-console-details')?.addEventListener('toggle', (e) => {
    e.currentTarget.dataset.userToggled = '1';
  });

  $('btn-team-check-patch')?.addEventListener('click', async () => {
    try {
      const res = await checkProgramUpdate({notifyToast:false,force:true}) || {ok:false,error:'当前窗口无法检查更新'};
      renderPatchStatus(res);
      if (res.ok && res.hasUpdate) {
        showToast(`发现 ORBIT 新版本 v${res.remoteVersion}，可点击「立即热更新并重启」`, 'success');
      } else if (res.ok) {
        showToast(`当前已是最新版本 v${res.currentVersion}`, 'success');
      } else {
        showToast(res.error || '检查更新失败', 'error');
      }
    } catch (err) {
      showToast(err.message || '检查更新失败', 'error');
    }
  });

  $('btn-team-apply-patch')?.addEventListener('click', async () => {
    const btn = $('btn-team-apply-patch');
    if (btn) {
      btn.disabled = true;
      btn.textContent = '正在下载校验...';
    }
    try {
      const res = await api.applyTeamPatch();
      showToast(`已成功更新至 v${res.newVersion}（更新 ${res.appliedFiles} 个文件），正在重启...`, 'success');
      setTimeout(() => api.relaunchApp(), 900);
    } catch (err) {
      showToast(err.message || '热更新失败，旧版本未受影响', 'error');
      if (btn) {
        btn.disabled = false;
        btn.textContent = '立即热更新并重启';
      }
    }
  });

  $('btn-team-publish-ann')?.addEventListener('click', async () => {
    const btn = $('btn-team-publish-ann');
    const title = ($('team-ann-title')?.value || '').trim();
    const content = ($('team-ann-content')?.value || '').trim();
    const level = $('team-ann-level')?.value || 'info';
    if (!title) {
      showToast('请先填写公告标题', 'error');
      return;
    }
    if (btn) {
      btn.disabled = true;
      btn.textContent = '正在广播...';
    }
    try {
      await api.saveTeamConfig({
        serverUrl: $('team-server-url')?.value || '',
        adminToken: $('team-admin-token')?.value || ''
      });
      const res = await api.adminPublishAnnouncement({ title, content, level });
      showToast(`已向全员广播团队公告：${title}`, 'success');
      if ($('team-ann-title')) $('team-ann-title').value = '';
      if ($('team-ann-content')) $('team-ann-content').value = '';
      if (res && res.announcement) {
        addOrbitNotification({
          dedupKey: `ann-${res.announcement.id}`,
          category: 'announcement',
          title: `${level === 'urgent' ? '🚨 ' : level === 'important' ? '📢 ' : ''}${res.announcement.title}`,
          body: res.announcement.content || `由 ${res.announcement.author || '管理员'} 发布`,
          time: res.announcement.createdAt
        });
      }
      if (typeof window.__orbitLoadTeamLogs === 'function') window.__orbitLoadTeamLogs();
    } catch (err) {
      showToast(err.message || '发布公告失败，请检查管理员密钥', 'error');
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = '广播团队公告';
      }
    }
  });

  // 管理员端：一键打包本机 resources/app 代码并发布增量热更新
  $('btn-team-publish-patch')?.addEventListener('click', async () => {
    const btn = $('btn-team-publish-patch');
    const ver = ($('team-patch-new-ver')?.value || '').trim();
    const changelog = ($('team-patch-new-log')?.value || '').trim();
    if (!ver) {
      showToast('请先填写新的版本号，例如 1.0.1', 'error');
      return;
    }
    if (btn) {
      btn.disabled = true;
      btn.textContent = '正在打包上传...';
    }
    try {
      await api.saveTeamConfig({
        serverUrl: $('team-server-url')?.value || '',
        adminToken: $('team-admin-token')?.value || ''
      });
      const res = await api.adminPublishTeamPatch({ version: ver, changelog });
      const kb = Math.max(1, Math.round((res.size || 0) / 1024));
      showToast(`增量热更新 v${res.appVersion} 发布成功（${res.fileCount} 个文件，仅 ${kb} KB）`, 'success');
      if ($('team-patch-new-ver')) $('team-patch-new-ver').value = '';
      if ($('team-patch-new-log')) $('team-patch-new-log').value = '';
      if (api.checkTeamPatch) {
        api.checkTeamPatch().then((r) => renderPatchStatus(r)).catch(() => {});
      }
      if (typeof window.__orbitLoadTeamLogs === 'function') window.__orbitLoadTeamLogs();
    } catch (err) {
      showToast(err.message || '发布热更新失败', 'error');
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = '一键打包本机代码并发布热更新';
      }
    }
  });

  // 全屏激活页：输入激活码一键激活（一码一机绑定硬件）
  const doActivateByCode = async () => {
    const msgEl = $('team-lock-status-msg');
    const btn = $('btn-team-lock-activate');
    const code = ($('team-lock-code-input')?.value || '').trim().toUpperCase();
    const name = ($('team-lock-member-name')?.value || '').trim();
    if (!code) {
      if (msgEl) msgEl.textContent = '请先输入管理员发放的激活码';
      return;
    }
    if (btn) {
      btn.disabled = true;
      btn.textContent = '正在激活...';
    }
    if (msgEl) msgEl.textContent = '正在核验激活码并绑定本机硬件...';
    try {
      const res = await api.activateTeamCode({ code, memberName: name });
      renderTeamStatusUI(res);
      hideTeamAuthLockOverlay();
      showToast(res.message || '激活成功，欢迎使用 ORBIT！', 'success');
      const sync = await api.syncTeamNow().catch(() => null);
      if (sync && sync.ok && !sync.empty) {
        await refreshOpsBoard();
        showToast(`已自动同步团队工作空间 v${sync.version}`, 'success');
      }
    } catch (err) {
      if (msgEl) msgEl.textContent = err.message || '激活失败，请核对激活码或联系管理员';
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = '立即激活';
      }
    }
  };

  $('btn-team-lock-activate')?.addEventListener('click', doActivateByCode);
  $('team-lock-code-input')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') doActivateByCode();
  });

  $('btn-team-lock-retry')?.addEventListener('click', async () => {
    const msgEl = $('team-lock-status-msg');
    if (msgEl) msgEl.textContent = '正在校验授权...';
    try {
      const res = await api.verifyTeamAuth();
      renderTeamStatusUI(res);
      if (res.ok && !res.isLocked) {
        hideTeamAuthLockOverlay();
        showToast(res.mode === 'offline-grace' ? res.message : '设备授权校验通过', 'success');
        if (res.mode === 'online' && res.hasNewData) {
          const sync = await api.syncTeamNow().catch(() => null);
          if (sync && sync.ok && !sync.empty) {
            await refreshOpsBoard();
            showToast(`已自动同步团队最新工作空间 v${sync.version}`, 'success');
          }
        }
      } else if (msgEl) {
        msgEl.textContent = res.error || '仍未获批，请等待管理员在控制台点击「批准」';
      }
    } catch (err) {
      if (msgEl) msgEl.textContent = err.message || '校验失败，请检查网络连接';
    }
  });
}

async function initTeamAuthOnStartup() {
  if (!api.getTeamStatus || !api.verifyTeamAuth) return;
  try {
    const status = await api.getTeamStatus();
    renderTeamStatusUI(status);
    if (!status.teamAuth || !status.teamAuth.serverUrl) return;

    const verify = await api.verifyTeamAuth();
    renderTeamStatusUI(verify);
    if (verify.isLocked) {
      showTeamAuthLockOverlay(verify, verify.error || '');
      return;
    }
    if (verify.mode === 'offline-grace' && verify.message) {
      showToast(verify.message, 'success');
      addOrbitNotification({
        dedupKey: `grace-${new Date().toISOString().slice(0, 10)}`,
        category: 'reminder',
        title: '当前处于离线宽限模式',
        body: verify.message
      });
      return;
    }
    if (verify.mode === 'online' && verify.hasNewData) {
      const sync = await api.syncTeamNow().catch(() => null);
      if (sync && sync.ok && !sync.empty) {
        await refreshOpsBoard();
        const msg = `已自动同步团队最新资料 v${sync.version}（文档 ${sync.stats.items} · 脚本 ${sync.stats.snippets} · 电话 ${sync.stats.contacts} · 手册 ${sync.stats.kbEntries}）`;
        showToast(`已自动同步团队最新资料 v${sync.version}（个人数据已保留）`, 'success');
        addOrbitNotification({
          dedupKey: `data-v${sync.version}`,
          category: 'update',
          title: `团队共享资料已自动更新至 v${sync.version}`,
          body: msg,
          actionLabel: '查看日志',
          actionType: 'open-team-settings'
        });
      }
    }
    if (verify.mode === 'online' && verify.pendingChangeCount > 0) {
      showToast(`有 ${verify.pendingChangeCount} 条成员共享变更待审批，请前往「设置 → 团队协作与授权」处理`, 'success');
      addOrbitNotification({
        dedupKey: `pending-${verify.pendingChangeCount}-${new Date().toISOString().slice(0, 13)}`,
        category: 'approval',
        title: `有 ${verify.pendingChangeCount} 条成员变更待审批`,
        body: '团队成员提交了新的共享资料变更，请尽快审核确认后同步全员。',
        actionLabel: '前往审批',
        actionType: 'open-team-settings'
      });
    }
    if (verify.mode === 'online') {
      await syncTeamAnnouncementsToNotifications();
    }
  } catch {}
}

// ==================== 顶部消息通知中心（更新 / 审批 / 公告 / 提醒） ====================
const NOTIF_STORAGE_KEY = 'orbit_notifications_v1';
let activeNotifCategory = 'all';
let availableProgramPatch = null;
let programPatchPending = null;
let lastProgramPatchCheckAt = 0;

function loadOrbitNotifications() {
  try {
    const raw = localStorage.getItem(NOTIF_STORAGE_KEY);
    const arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

function saveOrbitNotifications(list) {
  try {
    localStorage.setItem(NOTIF_STORAGE_KEY, JSON.stringify((list || []).slice(0, 80)));
  } catch {}
}

function updateNotifBadge() {
  const list = loadOrbitNotifications();
  const unread = list.filter((n) => !n.read).length;
  const badge = $('notif-badge');
  if (badge) {
    badge.textContent = unread > 99 ? '99+' : unread ? String(unread) : availableProgramPatch ? '↑' : '0';
    badge.title = availableProgramPatch ? `待更新 v${availableProgramPatch.remoteVersion}` : `${unread} 条未读消息`;
    badge.classList.toggle('hidden', unread === 0 && !availableProgramPatch);
  }
  const sub = $('notif-subtitle');
  if (sub) {
    sub.textContent = unread > 0 ? `${unread} 条未读消息 · 共 ${list.length} 条` : `全部已读 · 共 ${list.length} 条`;
  }
}

function addOrbitNotification({ dedupKey = '', category = 'update', title = '', body = '', time = '', actionLabel = '', actionType = '' } = {}) {
  if (!title) return;
  const list = loadOrbitNotifications();
  if (dedupKey && list.some((n) => n.dedupKey === dedupKey)) {
    return;
  }
  const item = {
    id: `ntf_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    dedupKey: dedupKey || '',
    category,
    title,
    body,
    time: time || new Date().toISOString(),
    read: false,
    actionLabel: actionLabel || '',
    actionType: actionType || ''
  };
  list.unshift(item);
  saveOrbitNotifications(list);
  updateNotifBadge();
  const pop = $('notifications-popover');
  if (pop && !pop.classList.contains('hidden')) {
    renderNotificationsPopover();
  }
}

async function checkProgramUpdate({ notifyToast = true, force = false } = {}) {
  if (!api.checkTeamPatch || (state.isIncognito && !force)) return null;
  if (programPatchPending) return programPatchPending;
  if (!force && Date.now() - lastProgramPatchCheckAt < 15000) return availableProgramPatch;
  lastProgramPatchCheckAt = Date.now();
  programPatchPending = (async () => {
    try {
      const patch = await api.checkTeamPatch();
      if (!patch || !patch.ok) return patch;
      if (typeof window.__orbitRenderPatchStatus === 'function') window.__orbitRenderPatchStatus(patch);
      if (!patch.hasUpdate) { availableProgramPatch = null; updateNotifBadge(); return patch; }
      const dedupKey = `patch-v${patch.remoteVersion}`;
      const existed = loadOrbitNotifications().some(n => n.dedupKey === dedupKey);
      availableProgramPatch = patch;
      addOrbitNotification({ dedupKey, category:'update', title:`发现新程序版本 v${patch.remoteVersion}`,
        body:patch.changelog || '增量热更新，保留个人数据。', actionLabel:'一键热更新', actionType:'open-team-settings' });
      updateNotifBadge();
      if (notifyToast && !existed) showToast(`发现 ORBIT 新版本 v${patch.remoteVersion}，点击顶部铃铛更新`, 'success');
      return patch;
    } catch (err) {
      // Keep already-discovered update visible on a transient network failure.
      return {ok:false,error:err.message || '暂时无法连接更新服务器'};
    }
  })().finally(() => { programPatchPending = null; });
  return programPatchPending;
}

function renderNotificationsPopover() {
  const host = $('notif-list');
  if (!host) return;
  updateNotifBadge();
  const all = loadOrbitNotifications();
  const filtered = activeNotifCategory === 'all' ? all : all.filter((n) => n.category === activeNotifCategory);
  if (filtered.length === 0) {
    host.innerHTML = '<div class="empty-state" style="padding:26px 12px;">暂无相关消息通知</div>';
    return;
  }
  const tagMap = {
    update: '更新',
    approval: '审批',
    announcement: '公告',
    reminder: '提醒'
  };
  host.innerHTML = '';
  for (const n of filtered) {
    const row = document.createElement('div');
    row.className = `notif-item${n.read ? '' : ' unread'}`;
    const dt = n.time ? new Date(n.time).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }) : '';
    const cat = tagMap[n.category] ? n.category : 'update';
    row.innerHTML = `
      <div class="notif-item-head">
        <div class="notif-item-title">
          ${n.read ? '' : '<span class="notif-unread-dot"></span>'}
          <span class="notif-tag ${cat}">${tagMap[cat]}</span>
          <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(n.title)}</span>
        </div>
        <span class="notif-item-time">${escapeHtml(dt)}</span>
      </div>
      ${n.body ? `<div class="notif-item-body">${escapeHtml(n.body)}</div>` : ''}
      ${n.actionLabel ? `<div class="notif-item-actions"><button type="button" class="btn-primary-sm notif-act-btn">${escapeHtml(n.actionLabel)}</button></div>` : ''}
    `;
    const markRead = () => {
      if (n.read) return;
      const latest = loadOrbitNotifications();
      const target = latest.find((x) => x.id === n.id);
      if (target) {
        target.read = true;
        saveOrbitNotifications(latest);
        updateNotifBadge();
      }
    };
    row.addEventListener('click', (e) => {
      if (e.target.closest('.notif-act-btn')) return;
      markRead();
      row.classList.remove('unread');
      row.querySelector('.notif-unread-dot')?.remove();
    });
    const actBtn = row.querySelector('.notif-act-btn');
    if (actBtn) {
      actBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        markRead();
        $('notifications-popover')?.classList.add('hidden');
        if (n.actionType === 'open-team-settings') {
          openSettingsModal('team');
          if (n.category === 'approval' || n.actionLabel === '查看日志') {
            switchTeamSubTab('audit');
          } else {
            switchTeamSubTab('sync');
          }
        } else if (n.actionType === 'restore-last-session') {
          if (typeof window.restoreSavedSessionTabsNow === 'function') {
            window.restoreSavedSessionTabsNow().catch(() => {});
          }
        }
      });
    }
    host.appendChild(row);
  }
}

async function syncTeamAnnouncementsToNotifications() {
  if (!api.getTeamAnnouncements) return;
  try {
    const res = await api.getTeamAnnouncements();
    const list = Array.isArray(res && res.announcements) ? res.announcements : [];
    const existing = loadOrbitNotifications();
    let newCount = 0;
    for (const ann of [...list].reverse()) {
      const key = `ann-${ann.id}`;
      if (existing.some((x) => x.dedupKey === key)) continue;
      const prefix = ann.level === 'urgent' ? '🚨 ' : ann.level === 'important' ? '📢 ' : '';
      addOrbitNotification({
        dedupKey: key,
        category: 'announcement',
        title: `${prefix}${ann.title}`,
        body: ann.content ? `${ann.content}${ann.author ? `（${ann.author}）` : ''}` : `发布人：${ann.author || '管理员'}`,
        time: ann.createdAt
      });
      newCount += 1;
    }
    if (newCount > 0) {
      showToast(`收到 ${newCount} 条新的团队公告，点击顶部铃铛查看`, 'success');
    }
  } catch {}
}

function switchOrbitRightTab(tabName = 'scripts') {
  const valid = ['scripts', 'todos', 'memo', 'tools'].includes(tabName) ? tabName : 'scripts';
  document.querySelectorAll('.orbit-right-tab[data-right-tab]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.rightTab === valid);
  });
  const map = {
    scripts: $('orbit-scripts-panel'),
    todos: $('orbit-todos-panel'),
    memo: $('orbit-memo-panel'),
    tools: $('orbit-tools-panel')
  };
  Object.entries(map).forEach(([k, el]) => {
    if (el) el.classList.toggle('hidden', k !== valid);
  });
  try {
    localStorage.setItem('orbit-right-tab', valid);
  } catch {}
}

function openOrbitQuickDrawer(tabName = 'scripts') {
  switchOrbitRightTab(tabName);
  $('orbit-quick-drawer-backdrop')?.classList.remove('hidden');
  $('orbit-quick-drawer')?.classList.remove('hidden');
  setTimeout(() => {
    if (tabName === 'scripts') $('ops-snippet-search')?.focus();
    else if (tabName === 'todos') $('ops-todo-input')?.focus();
    else if (tabName === 'memo') $('ops-memo-textarea')?.focus();
    else if (tabName === 'tools') $('ops-cidr-input')?.focus();
  }, 60);
}

function closeOrbitQuickDrawer() {
  $('orbit-quick-drawer-backdrop')?.classList.add('hidden');
  $('orbit-quick-drawer')?.classList.add('hidden');
}

function bindOrbitRightTabs() {
  $('orbit-right-tabs')?.addEventListener('click', (e) => {
    const btn = e.target.closest('.orbit-right-tab[data-right-tab]');
    if (!btn) return;
    switchOrbitRightTab(btn.dataset.rightTab || 'scripts');
  });

  document.querySelectorAll('[data-open-quick-drawer]').forEach((btn) => {
    btn.addEventListener('click', () => {
      openOrbitQuickDrawer(btn.dataset.openQuickDrawer || 'scripts');
    });
  });

  $('btn-close-quick-drawer')?.addEventListener('click', closeOrbitQuickDrawer);
  $('orbit-quick-drawer-backdrop')?.addEventListener('click', closeOrbitQuickDrawer);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && $('orbit-quick-drawer') && !$('orbit-quick-drawer').classList.contains('hidden')) {
      closeOrbitQuickDrawer();
    }
  });
}

function bindNotificationEvents() {
  updateNotifBadge();
  const btn = $('btn-notifications');
  const pop = $('notifications-popover');
  btn?.addEventListener('click', (e) => {
    e.stopPropagation();
    if (!pop) return;
    const willOpen = pop.classList.contains('hidden');
    closeAllPopovers();
    if (willOpen) {
      pop.classList.remove('hidden');
      renderNotificationsPopover();
      checkProgramUpdate({notifyToast:false,force:true}).catch(() => {});
      pollTeamUpdatesQuietly({ notifyToast: false }).catch(() => {});
    }
  });
  $('notif-filter-bar')?.addEventListener('click', (e) => {
    const pill = e.target.closest('.notif-filter-pill[data-notif-cat]');
    if (!pill) return;
    activeNotifCategory = pill.dataset.notifCat || 'all';
    document.querySelectorAll('.notif-filter-pill').forEach((el) => {
      el.classList.toggle('active', el === pill);
    });
    renderNotificationsPopover();
  });
  $('btn-notif-read-all')?.addEventListener('click', () => {
    const list = loadOrbitNotifications().map((n) => ({ ...n, read: true }));
    saveOrbitNotifications(list);
    renderNotificationsPopover();
    showToast('已全部标记为已读', 'success');
  });
  $('btn-notif-clear')?.addEventListener('click', () => {
    saveOrbitNotifications([]);
    renderNotificationsPopover();
    showToast('已清空通知记录', 'success');
  });
  $('btn-set-default-browser')?.addEventListener('click', async () => {
    try {
      if (!api.registerDefaultBrowser) return;
      await api.registerDefaultBrowser();
      showToast('已打开系统「默认应用」，请选择「ORBIT 澜舟浏览器」设为默认', 'success');
      setTimeout(() => refreshDefaultBrowserStatus(), 3500);
    } catch (err) {
      showToast(err.message || '注册默认浏览器失败', 'error');
    }
  });

  // 独立检查程序更新，不依赖团队数据同步或复验是否完成。
  if (!state.isIncognito && !window.__orbitPatchPollTimer) {
    setTimeout(() => checkProgramUpdate().catch(() => {}), 800);
    window.__orbitPatchPollTimer = setInterval(() => checkProgramUpdate().catch(() => {}), 60000);
    window.addEventListener('focus', () => checkProgramUpdate().catch(() => {}));
    document.addEventListener('visibilitychange', () => { if (!document.hidden) checkProgramUpdate().catch(() => {}); });
    window.addEventListener('online', () => checkProgramUpdate({force:true}).catch(() => {}));
  }
  // 团队共享资料与审批公告继续每 3 分钟静默巡检。
  if (!window.__orbitTeamPollTimer) {
    window.__orbitTeamPollTimer = setInterval(() => {
      pollTeamUpdatesQuietly({ notifyToast: true }).catch(() => {});
    }, 3 * 60 * 1000);
  }
}

let __orbitTeamPolling = false;
async function pollTeamUpdatesQuietly({ notifyToast = false } = {}) {
  if (__orbitTeamPolling || !api.getTeamStatus || !api.verifyTeamAuth) return;
  __orbitTeamPolling = true;
  try {
    const st = await api.getTeamStatus();
    if (!st || !st.teamAuth || !st.teamAuth.serverUrl || st.teamAuth.status !== 'approved') return;

    const verify = await api.verifyTeamAuth().catch(() => null);
    if (verify && verify.mode === 'online') {
      if (verify.hasNewData && api.syncTeamNow) {
        const sync = await api.syncTeamNow().catch(() => null);
        if (sync && sync.ok && !sync.empty) {
          await refreshOpsBoard();
          const msg = `已自动同步团队最新资料 v${sync.version}（文档 ${sync.stats.items} · 脚本 ${sync.stats.snippets} · 电话 ${sync.stats.contacts} · 手册 ${sync.stats.kbEntries}）`;
          addOrbitNotification({
            dedupKey: `data-v${sync.version}`,
            category: 'update',
            title: `团队共享资料已更新至 v${sync.version}`,
            body: msg,
            actionLabel: '查看日志',
            actionType: 'open-team-settings'
          });
          if (notifyToast) showToast(`团队共享资料已自动更新至 v${sync.version}`, 'success');
        }
      }
      if (verify.pendingChangeCount > 0) {
        addOrbitNotification({
          dedupKey: `pending-${verify.pendingChangeCount}-${new Date().toISOString().slice(0, 13)}`,
          category: 'approval',
          title: `有 ${verify.pendingChangeCount} 条成员变更待审批`,
          body: '团队成员提交了新的共享资料变更，请尽快审核确认后同步全员。',
          actionLabel: '前往审批',
          actionType: 'open-team-settings'
        });
      }
    }

    await syncTeamAnnouncementsToNotifications();
    const pop = $('notifications-popover');
    if (pop && !pop.classList.contains('hidden')) {
      renderNotificationsPopover();
    }
  } finally {
    __orbitTeamPolling = false;
  }
}

async function refreshDefaultBrowserStatus() {
  const pill = $('default-browser-status');
  const btn = $('btn-set-default-browser');
  if (!pill || !api.isDefaultBrowser) return;
  try {
    const isDef = await api.isDefaultBrowser();
    pill.className = `team-status-pill ${isDef ? 'approved' : 'standalone'}`;
    pill.textContent = isDef ? '已是默认浏览器' : '未设为默认';
    if (btn) btn.textContent = isDef ? '已设为默认（重新打开系统设置）' : '一键设为默认浏览器';
  } catch {}
}

async function refreshDownloadDirSettingUI() {
  const input = $('setting-download-dir');
  const chk = $('setting-ask-download');
  if (chk) chk.checked = Boolean(state.settings && state.settings.askDownloadLocation);
  if (input) {
    const custom = state.settings && state.settings.downloadDir;
    if (custom) {
      input.value = custom;
    } else if (api.getDefaultDownloadDir) {
      const def = await api.getDefaultDownloadDir().catch(() => '');
      input.value = def || '';
    }
  }
}

function renderSettingsAdBlockWhitelist() {
  const host = $('settings-adblock-whitelist');
  if (!host) return;
  const list = (state.adBlockConfig && state.adBlockConfig.whitelist) || [];
  if (list.length === 0) {
    host.innerHTML = '<div class="empty-state" style="padding:8px;">暂无白名单站点（全站默认开启广告与追踪参数拦截）</div>';
    return;
  }
  host.innerHTML = '';
  for (const domain of list) {
    const row = document.createElement('div');
    row.className = 'trusted-cert-item';
    row.innerHTML = `<code>${escapeHtml(domain)}</code><button type="button" class="link-btn">移除</button>`;
    row.querySelector('button').addEventListener('click', async () => {
      state.adBlockConfig = await api.toggleAdBlockWhitelist(domain);
      updateAdBlockUI();
      renderSettingsAdBlockWhitelist();
      showToast(`已恢复对 ${domain} 的广告拦截`, 'success');
    });
    host.appendChild(row);
  }
}

function renderSettingsZapperList() {
  const host = $('settings-zapper-list');
  if (!host) return;
  const entries = Object.entries(state.zappedSelectors || {}).filter(([, arr]) => Array.isArray(arr) && arr.length > 0);
  if (entries.length === 0) {
    host.innerHTML = '<div class="empty-state" style="padding:8px;">暂无已屏蔽元素的站点</div>';
    return;
  }
  host.innerHTML = '';
  for (const [domain, arr] of entries) {
    const row = document.createElement('div');
    row.className = 'trusted-cert-item';
    row.innerHTML = `<span><code>${escapeHtml(domain)}</code> · 已屏蔽 ${arr.length} 处元素</span><button type="button" class="link-btn">全部恢复</button>`;
    row.querySelector('button').addEventListener('click', async () => {
      state.zappedSelectors = await api.clearZappedSelectors(domain);
      renderSettingsZapperList();
      showToast(`已恢复 ${domain} 被屏蔽的网页元素`, 'success');
    });
    host.appendChild(row);
  }
}

function renderAboutRuntimeAndStats(rtInfo) {
  const verEl = $('about-app-ver');
  const rtEl = $('about-runtime-ver');
  const grid = $('about-stats-grid');
  if (verEl) verEl.textContent = `ORBIT 运维浏览器 v${(rtInfo && rtInfo.appVersion) || '1.0.0'}`;
  if (rtEl && rtInfo) {
    rtEl.textContent = `Electron ${rtInfo.electron} · Chromium ${rtInfo.chrome} · Node ${rtInfo.node}`;
  }
  if (!grid) return;
  const ob = state.opsBoard || {};
  const stats = [
    { label: '加密账号', val: (state.allAccounts || []).length },
    { label: '运维文档卡片', val: (ob.items || []).length },
    { label: '常用脚本', val: (ob.snippets || []).length },
    { label: '单位电话本', val: (ob.contacts || []).length },
    { label: 'FAQ / 手册', val: (ob.kbEntries || []).length },
    { label: '系统版本记录', val: (ob.releases || []).length }
  ];
  grid.innerHTML = stats
    .map((s) => `<div class="about-stat-tile"><strong>${s.val}</strong><span>${s.label}</span></div>`)
    .join('');
}

async function openSettingsModal(defaultTab = 'general') {
  const [settings, info, cacheBytes, trustedCerts, adBlockCfg, zappedMap, rtInfo] = await Promise.all([
    api.getSettings(),
    api.getVaultInfo(),
    api.getCacheSize(),
    api.listTrustedCerts(),
    api.getAdBlockConfig(),
    api.getZappedSelectors(),
    api.getRuntimeInfo().catch(() => null)
  ]);
  state.settings = settings;
  state.adBlockConfig = adBlockCfg || state.adBlockConfig;
  state.zappedSelectors = zappedMap || state.zappedSelectors;
  const curTheme = normalizeThemeKey(settings.theme || 'blackgold');
  els.settingSearchEngine.value = settings.searchEngine || 'bing';
  if (els.settingTheme) els.settingTheme.value = curTheme;
  document.querySelectorAll('#settings-theme-swatches [data-setting-theme-pick]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.settingThemePick === curTheme);
  });
  if (els.settingDefaultZoom) els.settingDefaultZoom.value = String(settings.defaultZoom || 1);
  if (els.settingNewtabMode) els.settingNewtabMode.value = settings.newTabMode || 'blank';
  if (els.settingNewtabCustomUrl) els.settingNewtabCustomUrl.value = settings.newTabCustomUrl || '';
  if (els.settingNewtabCustomWrap) {
    els.settingNewtabCustomWrap.classList.toggle('hidden', (settings.newTabMode || 'blank') !== 'custom');
  }
  els.settingAutoSave.checked = settings.autoSavePrompt !== false;
  if (els.settingRestoreSession) els.settingRestoreSession.checked = Boolean(settings.restoreSession);
  if (els.settingBookmarksDock) els.settingBookmarksDock.checked = settings.bookmarksSidebarOpen !== false;
  if (els.settingOffworkEnabled) els.settingOffworkEnabled.checked = settings.offWorkEnabled !== false;
  syncOffWorkSelects(settings.offWorkTime || '18:00');
  if (els.settingOffworkWeekends) els.settingOffworkWeekends.checked = settings.offWorkWeekends !== false;
  if (els.settingWorkspaceNickname) els.settingWorkspaceNickname.value = settings.workspaceNickname || '运维工作台';
  if (els.settingOpsViewMode) els.settingOpsViewMode.value = state.opsViewMode || 'card';
  if (els.settingOpsPageSize) els.settingOpsPageSize.value = String(state.opsPageSize ?? 15);
  if (els.settingPunchReminder) els.settingPunchReminder.checked = settings.punchReminderEnabled !== false;
  if (els.settingPunchLead) els.settingPunchLead.value = String(settings.punchReminderLeadMin || 30);
  if (els.settingPunchUrl) els.settingPunchUrl.value = settings.punchReminderUrl || 'http://192.0.0.48:8018/Frame.aspx';
  if (els.settingMouseGestures) els.settingMouseGestures.checked = settings.mouseGesturesEnabled !== false;
  if (els.settingScreenshotShortcut) els.settingScreenshotShortcut.value = settings.screenshotShortcut ?? 'Ctrl+Shift+X';
  if (els.settingScreenshotLongShortcut) els.settingScreenshotLongShortcut.value = settings.screenshotLongShortcut ?? 'Ctrl+Shift+Q';
  if (els.settingScreenshotAction) els.settingScreenshotAction.value = settings.screenshotDefaultAction || 'desktop';
  if (api.syncScreenshotShortcuts) {
    api.syncScreenshotShortcuts({}).then((res) => {
      if (res && res.report) renderScreenshotShortcutReport(res.report);
    }).catch(() => {});
  }
  if (els.settingAdblockEnabled) els.settingAdblockEnabled.checked = state.adBlockConfig.enabled !== false;
  if (els.settingHibernateMin) els.settingHibernateMin.value = String(settings.hibernateIdleMin ?? 0);
  if (els.settingLazyRestoreTabs) els.settingLazyRestoreTabs.checked = Boolean(settings.lazyRestoreTabs);
  if (els.settingLockTimeout) els.settingLockTimeout.value = String(settings.vaultLockTimeoutMin ?? 15);
  if (els.settingClipboardClear) els.settingClipboardClear.value = String(settings.clipboardClearSec ?? 30);
  els.infoEncMode.textContent = info.encryptionMode;
  els.infoFilePath.textContent = info.filePath;
  els.infoCacheSize.textContent = `当前缓存：${formatBytes(cacheBytes)}`;
  renderTrustedCertsList(trustedCerts);
  renderSettingsAdBlockWhitelist();
  renderSettingsZapperList();
  renderAboutRuntimeAndStats(rtInfo);
  switchSettingsTab(typeof defaultTab === 'string' ? defaultTab : 'general');
  els.settingsModal.classList.remove('hidden');
}

function renderTrustedCertsList(certs) {
  if (!els.trustedCertsList) return;
  if (!certs || certs.length === 0) {
    els.trustedCertsList.innerHTML = '<div class="empty-state" style="padding:8px;">暂无永久信任的自签名证书站点</div>';
    return;
  }
  els.trustedCertsList.innerHTML = '';
  for (const c of certs) {
    const row = document.createElement('div');
    row.className = 'trusted-cert-row';
    row.innerHTML = `
      <span title="${escapeHtml(c.fingerprint || '')}">${escapeHtml(c.host)}</span>
      <button type="button" class="mini-btn danger">撤销信任</button>
    `;
    row.querySelector('button').addEventListener('click', async () => {
      await api.revokeCertTrust(c.host);
      state.certWarningHosts.delete(String(c.host).toLowerCase());
      renderTrustedCertsList(await api.listTrustedCerts());
      updateNavControls();
      showToast(`已撤销对 ${c.host} 的证书信任`, 'success');
    });
    els.trustedCertsList.appendChild(row);
  }
}

function closeHealthModal() {
  if (els.healthModal) els.healthModal.classList.add('hidden');
}

// ==================== Google Authenticator (2FA) 离线批量导入 ====================
let gaParsedEntries = [];

function openGaImportModal() {
  closeSettingsModal();
  gaParsedEntries = [];
  els.gaUriInput.value = '';
  els.gaError.classList.add('hidden');
  els.gaPreviewWrap.classList.add('hidden');
  els.gaPreviewList.innerHTML = '';
  els.gaImportModal.classList.remove('hidden');
}

function closeGaImportModal() {
  if (els.gaImportModal) els.gaImportModal.classList.add('hidden');
  gaParsedEntries = [];
}

function renderGaPreview(entries) {
  gaParsedEntries = entries.map((item) => ({ ...item, selected: true, bindAccountId: '__auto__' }));
  els.gaError.classList.add('hidden');
  els.gaPreviewTitle.textContent = `已解析到 ${gaParsedEntries.length} 个 2FA 账号`;
  els.gaPreviewList.innerHTML = '';

  const accountOptions = state.allAccounts
    .map((a) => `<option value="${escapeHtml(a.id)}">绑定：${escapeHtml(a.title)} (${escapeHtml(a.username || a.domain)})</option>`)
    .join('');

  gaParsedEntries.forEach((entry, idx) => {
    const row = document.createElement('div');
    row.className = 'ga-entry-row';
    row.innerHTML = `
      <input type="checkbox" checked data-ga-chk="${idx}" />
      <div class="ga-entry-main">
        <div class="ga-entry-title">${escapeHtml(entry.issuer)}</div>
        <div class="ga-entry-sub">${escapeHtml(entry.username || entry.name || '无用户名')}</div>
      </div>
      <span class="ga-entry-code">${escapeHtml(entry.previewCode || '------')}</span>
      <select class="ga-entry-bind" data-ga-bind="${idx}">
        <option value="__auto__">自动匹配已有账号</option>
        <option value="__new__">新建独立 2FA 条目</option>
        ${accountOptions}
      </select>
    `;
    row.querySelector(`[data-ga-chk="${idx}"]`).addEventListener('change', (e) => {
      gaParsedEntries[idx].selected = e.target.checked;
    });
    row.querySelector(`[data-ga-bind="${idx}"]`).addEventListener('change', (e) => {
      gaParsedEntries[idx].bindAccountId = e.target.value;
    });
    els.gaPreviewList.appendChild(row);
  });

  els.gaPreviewWrap.classList.remove('hidden');
}

function showGaError(msg) {
  els.gaError.textContent = msg || '解析失败';
  els.gaError.classList.remove('hidden');
}

async function openHealthModal() {
  const res = await api.getPasswordHealth();
  if (res && res.needUnlock) {
    openVaultLockModal('auto', openHealthModal);
    return;
  }
  if (!res || !res.ok) return;

  els.healthScoreBadge.textContent = `${res.score} 分`;
  els.healthScoreBadge.className = res.score >= 85 ? 'tag-pill matched' : 'tag-pill';
  els.healthScoreBadge.style.color = res.score >= 85 ? '' : res.score >= 60 ? 'var(--warning)' : 'var(--danger)';

  els.healthSummary.innerHTML = `
    <div class="health-stat-card">
      <div class="health-stat-num">${res.weak.length}</div>
      <div class="health-stat-label">弱密码账号</div>
    </div>
    <div class="health-stat-card">
      <div class="health-stat-num">${res.reusedGroups.length}</div>
      <div class="health-stat-label">重复密码组</div>
    </div>
    <div class="health-stat-card">
      <div class="health-stat-num">${res.totpCount} / ${res.total}</div>
      <div class="health-stat-label">已开启 2FA</div>
    </div>
  `;

  els.healthBody.innerHTML = '';
  if (res.weak.length === 0 && res.reusedGroups.length === 0) {
    els.healthBody.innerHTML = '<div class="cert-alert safe">🎉 非常棒！当前密码库未发现弱密码或跨站重复密码。</div>';
  } else {
    if (res.weak.length > 0) {
      const h = document.createElement('div');
      h.className = 'health-section-title';
      h.textContent = `⚠️ 弱密码（${res.weak.length} 条）`;
      els.healthBody.appendChild(h);
      for (const item of res.weak) {
        const row = document.createElement('div');
        row.className = 'health-item';
        row.innerHTML = `
          <div class="health-item-main">
            <div class="health-item-title">${escapeHtml(item.title)} (${escapeHtml(item.username || item.domain)})</div>
            <div class="health-item-sub">${escapeHtml(item.reason)}</div>
          </div>
          <button type="button" class="mini-btn primary">立即修改</button>
        `;
        row.querySelector('button').addEventListener('click', () => {
          const full = state.allAccounts.find((a) => a.id === item.id);
          if (full) {
            closeHealthModal();
            openAccountModal(full);
          }
        });
        els.healthBody.appendChild(row);
      }
    }

    if (res.reusedGroups.length > 0) {
      const h = document.createElement('div');
      h.className = 'health-section-title';
      h.textContent = `🔁 重复使用同一密码（${res.reusedGroups.length} 组）`;
      els.healthBody.appendChild(h);
      res.reusedGroups.forEach((group, idx) => {
        const row = document.createElement('div');
        row.className = 'health-item';
        const names = group.map((g) => g.title || g.domain).join('、');
        row.innerHTML = `
          <div class="health-item-main">
            <div class="health-item-title">第 ${idx + 1} 组 · 共 ${group.length} 个账号共用相同密码</div>
            <div class="health-item-sub">${escapeHtml(names)}</div>
          </div>
          <button type="button" class="mini-btn primary">去修改</button>
        `;
        row.querySelector('button').addEventListener('click', () => {
          const full = state.allAccounts.find((a) => a.id === group[0].id);
          if (full) {
            closeHealthModal();
            openAccountModal(full);
          }
        });
        els.healthBody.appendChild(row);
      });
    }
  }

  els.healthModal.classList.remove('hidden');
}

function closeSettingsModal() {
  els.settingsModal.classList.add('hidden');
}

function closeAllPopovers(exceptEl = null) {
  const list = [
    els.siteVaultPopover,
    $('bookmark-popover'),
    els.downloadsPopover,
    $('notifications-popover'),
    els.historyPopover,
    els.qrPopover,
    els.certPopover,
    els.adblockPopover,
    els.workspacePopover,
    $('container-popover'),
    $('container-fan-panel'),
    els.autoRefreshPopover,
    els.screenshotPopover,
    els.addressSuggestions,
    els.themePalettePopover,
    els.orbitCmdDropdown
  ];
  for (const el of list) {
    if (el && el !== exceptEl) {
      if (el === els.autoRefreshPopover) hideAutoRefreshPopover();
      else el.classList.add('hidden');
    }
  }
}

// ==================== 多工作区 (Workspaces：ws-default 固定为「工作空间」主页) ====================
const WORKSPACE_HOME_SVG =
  '<svg viewBox="0 0 16 16" fill="none"><rect x="2" y="2" width="5" height="5" rx="1.4" fill="currentColor"/><rect x="9" y="2" width="5" height="5" rx="1.4" fill="currentColor" fill-opacity="0.45"/><rect x="2" y="9" width="5" height="5" rx="1.4" fill="currentColor" fill-opacity="0.45"/><rect x="9" y="9" width="5" height="5" rx="1.4" fill="currentColor"/></svg>';

function goToWorkspaceHome() {
  showWorkspaceHome({ workspaceId: 'ws-default' });
}

function renderWorkspaceUI() {
  const cur = state.workspaces.find((w) => w.id === state.activeWorkspaceId) || state.workspaces[0];
  const isHomeWs = cur && cur.id === 'ws-default';
  const isViewingHome = !getActiveTab();
  if (cur && els.wsCurrentIcon && els.wsCurrentName) {
    if (isHomeWs) {
      els.wsCurrentIcon.innerHTML = WORKSPACE_HOME_SVG;
      els.wsCurrentName.textContent = '工作空间';
    } else {
      els.wsCurrentIcon.textContent = cur.icon || '✨';
      els.wsCurrentName.textContent = cur.name || '工作区';
    }
  }
  if (els.btnWorkspaceSwitch) {
    els.btnWorkspaceSwitch.classList.toggle('is-home-ws', Boolean(isHomeWs));
    els.btnWorkspaceSwitch.classList.toggle('is-viewing-home', Boolean(isViewingHome));
  }
  if (!els.workspaceList) return;
  els.workspaceList.innerHTML = '';
  for (const ws of state.workspaces) {
    const isDefault = ws.id === 'ws-default';
    const count = getWorkspaceTabs(ws.id).length;
    const row = document.createElement('div');
    row.className = `ws-item ${ws.id === state.activeWorkspaceId ? 'active' : ''} ${isDefault ? 'is-pinned-ws' : ''}`;
    row.innerHTML = `
      <div class="ws-item-left">
        <span class="ws-item-icon">${isDefault ? WORKSPACE_HOME_SVG : escapeHtml(ws.icon || '✨')}</span>
        <span>${escapeHtml(isDefault ? '工作空间' : ws.name)}</span>
        ${isDefault ? '<em class="ws-pin-tag">主页</em>' : ''}
      </div>
      <div class="ws-item-right">
        <span>${count} 标签</span>
        ${!isDefault ? '<button type="button" class="find-nav-btn" data-ws-del="1" title="删除工作区">✕</button>' : ''}
      </div>
    `;
    const delBtn = row.querySelector('[data-ws-del]');
    if (delBtn) {
      delBtn.addEventListener('click', async (e) => {
        e.stopPropagation();
        const ok = await showConfirm(`确定删除工作区「${ws.name}」吗？（该工作区的标签页将移回「工作空间」）`, '删除工作区');
        if (!ok) return;
        for (const t of state.tabs) {
          if (t.workspaceId === ws.id) t.workspaceId = 'ws-default';
        }
        await api.deleteWorkspace(ws.id);
        state.workspaces = await api.listWorkspaces();
        if (state.activeWorkspaceId === ws.id) {
          switchWorkspace('ws-default');
        } else {
          renderWorkspaceUI();
        }
        scheduleSaveSessionTabs();
        showToast(`已删除工作区「${ws.name}」`);
      });
    }
    row.addEventListener('click', () => {
      els.workspacePopover.classList.add('hidden');
      switchWorkspace(ws.id);
    });
    els.workspaceList.appendChild(row);
  }
}

function switchWorkspace(wsId) {
  if (!wsId || state.activeWorkspaceId === wsId) return;
  state.activeWorkspaceId = wsId;
  const wsTabs = getWorkspaceTabs(wsId);
  if (wsTabs.length === 0) {
    showWorkspaceHome();
  } else {
    const lastActive = [...wsTabs].sort((a, b) => (b.lastActiveAt || 0) - (a.lastActiveAt || 0))[0];
    switchToTab(lastActive.id);
  }
  renderWorkspaceUI();
  const cur = state.workspaces.find((w) => w.id === wsId);
  if (cur) showToast(`已切换到工作区：${cur.icon} ${cur.name}`, 'info');
}

// ==================== 极简沉浸模式 (Zen / Compact Mode) ====================
let zenHideTimer = null;
function toggleZenMode(forceState = null) {
  const next = forceState !== null ? Boolean(forceState) : !state.zenMode;
  state.zenMode = next;
  document.body.classList.toggle('zen-mode', next);
  document.body.classList.remove('zen-reveal');
  showToast(next ? '已进入极简沉浸模式（鼠标移至顶部唤出栏，Ctrl+Shift+Z 退出）' : '已退出沉浸模式');
}

function revealZenBars() {
  if (!state.zenMode) return;
  clearTimeout(zenHideTimer);
  document.body.classList.add('zen-reveal');
}

function scheduleHideZenBars() {
  if (!state.zenMode) return;
  clearTimeout(zenHideTimer);
  zenHideTimer = setTimeout(() => {
    if (document.activeElement === els.addressInput) return;
    document.body.classList.remove('zen-reveal');
  }, 450);
}

// ==================== 侧边常驻 Web Panel 快捷抽屉 ====================
function toggleWebPanelDrawer(forceOpen = null) {
  const isOpen = els.webpanelDrawer.classList.contains('open');
  const next = forceOpen !== null ? Boolean(forceOpen) : !isOpen;
  if (next) {
    // 与密码库抽屉互斥，避免右侧同时开两个大抽屉挤压主画面
    els.vaultDrawer.classList.remove('open');
    els.btnToggleVault.classList.remove('active');
  }
  els.webpanelDrawer.classList.toggle('open', next);
  els.btnWebpanel.classList.toggle('active', next);
  if (next) {
    renderWebPanelTabs();
    const targetId = state.activeWebPanelId || (state.webPanels[0] && state.webPanels[0].id);
    if (targetId) selectWebPanel(targetId);
  }
}

function renderWebPanelTabs() {
  if (!els.webpanelTabs) return;
  els.webpanelTabs.innerHTML = '';
  for (const p of state.webPanels) {
    const btn = document.createElement('button');
    btn.className = `wp-tab-btn ${p.id === state.activeWebPanelId ? 'active' : ''}`;
    btn.innerHTML = `
      <span>${escapeHtml(p.icon || '🌐')}</span>
      <span>${escapeHtml(p.title)}</span>
      ${state.webPanels.length > 1 ? '<span class="wp-tab-del" title="移除面板">✕</span>' : ''}
    `;
    const del = btn.querySelector('.wp-tab-del');
    if (del) {
      del.addEventListener('click', async (e) => {
        e.stopPropagation();
        await api.deleteWebPanel(p.id);
        const wv = state.webPanelViews.get(p.id);
        if (wv) {
          try { wv.remove(); } catch {}
          state.webPanelViews.delete(p.id);
        }
        state.webPanels = await api.listWebPanels();
        if (state.activeWebPanelId === p.id) {
          state.activeWebPanelId = state.webPanels[0] ? state.webPanels[0].id : '';
        }
        renderWebPanelTabs();
        if (state.activeWebPanelId) selectWebPanel(state.activeWebPanelId);
        showToast(`已移除侧边面板「${p.title}」`);
      });
    }
    btn.addEventListener('click', () => selectWebPanel(p.id));
    els.webpanelTabs.appendChild(btn);
  }
}

function selectWebPanel(panelId) {
  const panel = state.webPanels.find((p) => p.id === panelId);
  if (!panel) return;
  state.activeWebPanelId = panel.id;
  if (!state.webPanelViews.has(panel.id)) {
    const wv = document.createElement('webview');
    wv.setAttribute('preload', state.webviewPreload);
    wv.setAttribute('allowpopups', 'true');
    wv.setAttribute('partition', state.partition);
    wv.setAttribute('src', panel.url);
    els.webpanelHost.appendChild(wv);
    state.webPanelViews.set(panel.id, wv);
  }
  for (const [id, wv] of state.webPanelViews.entries()) {
    wv.classList.toggle('active', id === panel.id);
  }
  renderWebPanelTabs();
}

function openWebPanelModal() {
  els.wpTitle.value = '';
  els.wpUrl.value = '';
  els.wpIcon.value = '✨';
  els.webpanelModal.classList.remove('hidden');
  els.wpTitle.focus();
}

function closeWebPanelModal() {
  if (els.webpanelModal) els.webpanelModal.classList.add('hidden');
}

// ==================== 网页元素橡皮擦 (Web Zap / Boost) ====================
function applyZappedToTab(tab) {
  if (!tab || !tab.webview || !tab.url) return;
  const host = getHostKey(tab.url);
  if (!host) return;
  const list = state.zappedSelectors[host] || [];
  try {
    tab.webview.send('vault:apply-zapped', list);
  } catch {}
}

function toggleZapperMode(forceState = null) {
  const tab = getActiveTab();
  if (!tab || !tab.webview || !tab.url) {
    showToast('请先打开一个网页再使用元素橡皮擦');
    return;
  }
  closeAllPopovers();
  const next = forceState !== null ? Boolean(forceState) : !state.zapperActive;
  state.zapperActive = next;
  try {
    tab.webview.send('vault:toggle-zapper', next);
  } catch {}
  updateAdBlockUI();
}

// ==================== 广告与追踪器拦截盾牌 UI ====================
function getActiveTabAdBlockCount() {
  const tab = getActiveTab();
  if (!tab || !tab.webview || !tab.url) return 0;
  try {
    return state.adBlockCounts.get(tab.webview.getWebContentsId()) || 0;
  } catch {
    return 0;
  }
}

function updateAdBlockUI() {
  if (!els.btnAdblock) return;
  const tab = getActiveTab();
  const host = tab && tab.url ? getHostKey(tab.url) : '';
  const enabled = state.adBlockConfig.enabled !== false;
  const isWhitelisted = Boolean(host && state.adBlockConfig.whitelist.includes(host));
  const count = getActiveTabAdBlockCount();

  els.btnAdblock.classList.toggle('active', enabled && !isWhitelisted);
  els.btnAdblock.classList.toggle('paused', !enabled || isWhitelisted);
  if (count > 0 && enabled && !isWhitelisted) {
    els.adblockCount.textContent = count > 99 ? '99+' : String(count);
    els.adblockCount.classList.remove('hidden');
  } else {
    els.adblockCount.classList.add('hidden');
  }

  if (els.adblockHostLabel) els.adblockHostLabel.textContent = host || '新标签页';
  if (els.adblockPageNum) els.adblockPageNum.textContent = String(count);
  if (els.chkAdblockGlobal) els.chkAdblockGlobal.checked = enabled;
  if (els.adblockStatusPill) {
    if (!enabled) {
      els.adblockStatusPill.textContent = '已关闭';
      els.adblockStatusPill.className = 'tag-pill';
    } else if (isWhitelisted) {
      els.adblockStatusPill.textContent = '白名单放行';
      els.adblockStatusPill.className = 'tag-pill';
    } else {
      els.adblockStatusPill.textContent = '保护中';
      els.adblockStatusPill.className = 'tag-pill matched';
    }
  }
  if (els.btnAdblockWhitelist) {
    els.btnAdblockWhitelist.disabled = !host;
    els.btnAdblockWhitelist.textContent = isWhitelisted
      ? `恢复对 ${host} 的广告拦截`
      : host
      ? `暂停对 ${host} 的拦截（加入白名单）`
      : '请先打开一个网页';
  }
  if (els.btnToggleZapper) {
    els.btnToggleZapper.disabled = !host;
    els.btnToggleZapper.textContent = state.zapperActive
      ? '退出元素橡皮擦 (Esc)'
      : '🧹 元素橡皮擦：点选永久隐藏烦人浮窗';
  }
  if (els.btnClearZapper) {
    const zappedCount = host && Array.isArray(state.zappedSelectors[host]) ? state.zappedSelectors[host].length : 0;
    els.btnClearZapper.classList.toggle('hidden', zappedCount === 0);
    els.btnClearZapper.textContent = `恢复本页已隐藏的元素 (${zappedCount})`;
  }
}

// ==================== 链接悬浮小窗预览 (Peek / Glance) ====================
function openPeekModal(url) {
  if (!url || !/^https?:\/\//i.test(url)) return;
  closePeekModal();
  state.peekUrl = url;
  els.peekTitle.textContent = extractDomainLabel(url) || '加载中...';
  els.peekUrl.textContent = url;

  const wv = document.createElement('webview');
  wv.setAttribute('preload', state.webviewPreload);
  wv.setAttribute('allowpopups', 'true');
  wv.setAttribute('plugins', '');
  wv.setAttribute('partition', tab.partition || state.partition);
  wv.setAttribute('src', url);

  wv.addEventListener('page-title-updated', (e) => {
    if (e.title) els.peekTitle.textContent = e.title;
  });
  wv.addEventListener('did-navigate', (e) => {
    state.peekUrl = e.url;
    els.peekUrl.textContent = e.url;
  });
  wv.addEventListener('did-navigate-in-page', (e) => {
    state.peekUrl = e.url;
    els.peekUrl.textContent = e.url;
  });

  els.peekWebviewHost.innerHTML = '';
  els.peekWebviewHost.appendChild(wv);
  state.peekWebview = wv;
  els.peekModal.classList.remove('hidden');
}

function closePeekModal() {
  if (els.peekModal) els.peekModal.classList.add('hidden');
  if (state.peekWebview) {
    try {
      state.peekWebview.remove();
    } catch {}
    state.peekWebview = null;
  }
  if (els.peekWebviewHost) els.peekWebviewHost.innerHTML = '';
  state.peekUrl = '';
}

// ==================== 沉浸式毛玻璃阅读模式 (Reader View) ====================
function openReaderMode() {
  const tab = getActiveTab();
  if (!tab || !tab.webview || !tab.url) {
    showToast('请先打开一篇网页文章再开启阅读模式');
    return;
  }
  closeAllPopovers();
  try {
    tab.webview.send('vault:extract-reader');
  } catch {
    showToast('当前页面无法提取正文', 'error');
  }
}

function renderReaderOverlay(payload) {
  if (!payload || payload.error || !Array.isArray(payload.blocks) || payload.blocks.length === 0) {
    showToast(payload?.error || '未能在当前页面检测到足够的正文内容', 'info');
    return;
  }
  state.readerOpen = true;
  state.readerMarkdown = payload.markdown || '';
  els.readerSourceHost.textContent = extractDomainLabel(payload.url) || payload.url || '';
  els.readerOverlay.setAttribute('data-reader-theme', state.readerTheme);
  els.readerArticle.style.fontSize = `${state.readerFontSize}px`;
  els.readerArticle.innerHTML = '';

  const h1 = document.createElement('h1');
  h1.textContent = payload.title || '无标题';
  els.readerArticle.appendChild(h1);

  if (payload.byline || payload.url) {
    const meta = document.createElement('div');
    meta.className = 'reader-byline';
    meta.textContent = [payload.byline, extractDomainLabel(payload.url)].filter(Boolean).join(' · ');
    els.readerArticle.appendChild(meta);
  }

  for (const blk of payload.blocks) {
    if (blk.type === 'heading') {
      const tag = `h${Math.min(4, Math.max(2, blk.level || 2))}`;
      const el = document.createElement(tag);
      el.textContent = blk.text;
      els.readerArticle.appendChild(el);
    } else if (blk.type === 'p') {
      const p = document.createElement('p');
      p.textContent = blk.text;
      els.readerArticle.appendChild(p);
    } else if (blk.type === 'quote') {
      const q = document.createElement('blockquote');
      q.textContent = blk.text;
      els.readerArticle.appendChild(q);
    } else if (blk.type === 'code') {
      const pre = document.createElement('pre');
      pre.textContent = blk.text;
      els.readerArticle.appendChild(pre);
    } else if (blk.type === 'list' && Array.isArray(blk.items)) {
      const listEl = document.createElement(blk.ordered ? 'ol' : 'ul');
      for (const it of blk.items) {
        const li = document.createElement('li');
        li.textContent = it;
        listEl.appendChild(li);
      }
      els.readerArticle.appendChild(listEl);
    } else if (blk.type === 'img' && blk.src) {
      const img = document.createElement('img');
      img.src = blk.src;
      img.alt = blk.alt || '';
      els.readerArticle.appendChild(img);
    }
  }

  els.readerOverlay.classList.remove('hidden');
}

function closeReaderMode() {
  state.readerOpen = false;
  if (els.readerOverlay) els.readerOverlay.classList.add('hidden');
}

function hideSitePopover() {
  els.siteVaultPopover.classList.add('hidden');
  state.sitePopoverQuery = '';
  if (els.popoverSearchInput) els.popoverSearchInput.value = '';
}

function hideDownloadsPopover() {
  els.downloadsPopover.classList.add('hidden');
}

function hideHistoryPopover() {
  els.historyPopover.classList.add('hidden');
}

function hideQrPopover() {
  els.qrPopover.classList.add('hidden');
}

function hideCertPopover() {
  els.certPopover.classList.add('hidden');
}

let autoRefreshTargetTabId = null;
function hideAutoRefreshPopover() {
  autoRefreshTargetTabId = null;
  els.autoRefreshPopover.classList.add('hidden');
}

function hideScreenshotPopover() {
  els.screenshotPopover.classList.add('hidden');
}

function hideAddressSuggestions() {
  if (els.addressSuggestions) els.addressSuggestions.classList.add('hidden');
  state.addressSuggestions = [];
  state.addressSugIndex = -1;
}

function buildAddressSuggestions(rawQuery) {
  const q = String(rawQuery || '').trim().toLowerCase();
  if (!q) return [];
  const items = [];
  const seenUrls = new Set();

  // 0. 纯本地零延迟即时工具（计算器 / 时间戳 / UUID / 单位换算 / Base64）
  if (window.VaultInstantTools) {
    const instant = window.VaultInstantTools.evaluateInstantQuery(rawQuery);
    for (const r of instant) {
      items.push({
        type: 'instant',
        badge: r.badge,
        title: r.title,
        sub: r.sub,
        run: async () => {
          await api.copyText(r.copyValue);
          showToast(`已复制：${r.copyValue}`, 'success');
        }
      });
    }
  }

  for (const bm of state.bookmarks) {
    if (`${bm.title} ${bm.url}`.toLowerCase().includes(q) && !seenUrls.has(bm.url)) {
      seenUrls.add(bm.url);
      items.push({
        type: 'bookmark',
        badge: '书签',
        title: bm.title || bm.url,
        sub: bm.url,
        run: () => navigateActiveTab(bm.url)
      });
    }
    if (items.length >= 4) break;
  }

  const accSource = state.allAccounts.length ? state.allAccounts : state.accounts;
  for (const acc of accSource) {
    if (`${acc.title} ${acc.domain} ${acc.username}`.toLowerCase().includes(q) && acc.url) {
      items.push({
        type: 'account',
        badge: '账号',
        title: acc.title,
        sub: `${acc.username || '(无用户名)'} · ${acc.domain || acc.url}`,
        run: () => openAccountInNewTab(acc)
      });
    }
    if (items.length >= 7) break;
  }

  for (const h of state.history) {
    if (`${h.title} ${h.url}`.toLowerCase().includes(q) && !seenUrls.has(h.url)) {
      seenUrls.add(h.url);
      items.push({
        type: 'history',
        badge: '历史',
        title: h.title || h.url,
        sub: h.url,
        run: () => navigateActiveTab(h.url)
      });
    }
    if (items.length >= 10) break;
  }

  return items;
}

function renderAddressSuggestions(query) {
  const items = buildAddressSuggestions(query);
  state.addressSuggestions = items;
  state.addressSugIndex = -1;
  if (!items.length) {
    hideAddressSuggestions();
    return;
  }
  closeAllPopovers(els.addressSuggestions);
  els.addressSuggestions.innerHTML = '';
  items.forEach((item, idx) => {
    const row = document.createElement('div');
    row.className = 'addr-sug-item';
    row.innerHTML = `
      <span class="addr-sug-badge ${item.type}">${escapeHtml(item.badge)}</span>
      <div class="addr-sug-main">
        <div class="addr-sug-title">${escapeHtml(item.title)}</div>
        <div class="addr-sug-sub">${escapeHtml(item.sub)}</div>
      </div>
    `;
    row.addEventListener('mousedown', (e) => {
      e.preventDefault();
      hideAddressSuggestions();
      item.run();
      els.addressInput.blur();
    });
    row.addEventListener('mouseenter', () => {
      state.addressSugIndex = idx;
      els.addressSuggestions.querySelectorAll('.addr-sug-item').forEach((n, i) => {
        n.classList.toggle('selected', i === idx);
      });
    });
    els.addressSuggestions.appendChild(row);
  });
  els.addressSuggestions.classList.remove('hidden');
}

// 后台闲置标签页自动休眠释放内存（读取设置中的 hibernateIdleMin，默认 0 表示关闭）
function hibernateIdleTabs() {
  const mins = Number(state.settings && state.settings.hibernateIdleMin !== undefined ? state.settings.hibernateIdleMin : 0);
  if (!Number.isFinite(mins) || mins <= 0) return;
  const IDLE_MS = mins * 60 * 1000;
  const now = Date.now();
  let changed = false;
  for (const tab of state.tabs) {
    if (
      tab.id !== state.activeTabId &&
      !tab.pinned &&
      tab.webview &&
      tab.url &&
      !tab.hibernated &&
      !tab.isAudible &&
      !tab.autoRefreshMin &&
      now - (tab.lastActiveAt || now) > IDLE_MS
    ) {
      try {
        tab.webview.remove();
      } catch {}
      tab.webview = null;
      tab.hibernated = true;
      tab.isLoading = false;
      changed = true;
    }
  }
  if (changed) renderTabs();
}

async function captureFullPageScreenshot() {
  const tab = getActiveTab();
  if (!tab || !tab.webview || !tab.url) {
    showToast('请先打开一个网页再长截图');
    return;
  }
  hideScreenshotPopover();
  showToast('正在生成整页长截图，请稍候...', 'info');
  try {
    const wcId = tab.webview.getWebContentsId();
    const { dataUrl, width, height } = await api.captureFullPage(wcId);
    state.latestScreenshotDataUrl = dataUrl;
    els.screenshotThumb.src = dataUrl;
    els.screenshotPreview.classList.remove('hidden');
    await api.copyImageDataUrl(dataUrl);
    showToast(`整页长截图已完成 (${width}×${height}) 并复制到剪贴板`, 'success');
  } catch (err) {
    showToast(`长截图失败：${err.message}`, 'error');
  }
}

async function printActiveTab() {
  const tab = getActiveTab();
  if (!tab || !tab.webview || !tab.url) {
    showToast('请先打开一个网页再打印');
    return;
  }
  try {
    const wcId = tab.webview.getWebContentsId();
    await api.printWebview(wcId);
  } catch (err) {
    showToast(`打印失败：${err.message}`, 'error');
  }
}

function setActiveTabAutoRefresh(minutes) {
  const tab = state.tabs.find(t => t.id === autoRefreshTargetTabId);
  if (!tab || tab.id !== state.activeTabId || !tab.webview || !tab.url) {
    hideAutoRefreshPopover();
    showToast('请在需要自动刷新的标签页重新打开设置', 'error');
    return false;
  }
  const value = Number(minutes);
  if (!Number.isFinite(value) || value < 0 || value > 120) return false;
  const m = value === 0 ? 0 : Math.max(1, Math.round(value));
  // Each runtime tab ID has its own interval and next deadline; no URL or partition sharing.
  tab.autoRefreshMin = m;
  tab.autoRefreshNextAt = m ? Date.now() + m * 60 * 1000 : 0;
  updateAutoRefreshUI();
  hideAutoRefreshPopover();
  renderTabs();
  showToast(m ? `已开启此标签页每 ${m} 分钟刷新，其他标签不受影响` : '已关闭此标签页自动刷新', 'success');
  return true;
}

function updateAutoRefreshUI() {
  const tab = getActiveTab();
  const active = Boolean(tab && tab.url && tab.autoRefreshMin > 0 && tab.autoRefreshNextAt > 0);
  els.btnAutoRefresh.classList.toggle('active', active);
  if (active) {
    const remainSec = Math.max(0, Math.ceil((tab.autoRefreshNextAt - Date.now()) / 1000));
    const mm = String(Math.floor(remainSec / 60)).padStart(2, '0');
    const ss = String(remainSec % 60).padStart(2, '0');
    els.autoRefreshBadge.textContent = `${mm}:${ss}`;
    els.autoRefreshBadge.classList.remove('hidden');
    els.arStatusText.textContent = `此标签每 ${tab.autoRefreshMin} 分钟刷新 · 剩余 ${mm}:${ss}`;
  } else {
    els.autoRefreshBadge.classList.add('hidden');
    els.arStatusText.textContent = '此标签未开启自动刷新';
  }
}

function tickEnabledTabAutoRefresh() {
  const now = Date.now();
  for (const tab of state.tabs) {
    if (!tab.webview || !tab.url || tab.hibernated || !(tab.autoRefreshMin > 0) || !(tab.autoRefreshNextAt > 0) || now < tab.autoRefreshNextAt) continue;
    // Avoid interrupting an ongoing navigation; retry when the tab is ready.
    if (tab.isLoading) continue;
    tab.autoRefreshNextAt = now + tab.autoRefreshMin * 60 * 1000;
    try { tab.webview.reload(); } catch {}
  }
  updateAutoRefreshUI();
}

async function toggleCertPopover() {
  const tab = getActiveTab();
  const isHidden = els.certPopover.classList.contains('hidden');
  closeAllPopovers();
  if (!isHidden) return;

  if (!tab || !tab.url) {
    els.certStatusTitle.textContent = 'ORBIT · 安全新标签页';
    els.certHost.textContent = '本地安全环境';
    els.certProtoBadge.textContent = '本地';
    els.certProtoBadge.className = 'tag-pill matched';
    els.certBody.innerHTML = '<div class="cert-alert safe">当前为 ORBIT 浏览器内置本地页面，所有密码与数据均加密存储在本机。</div>';
    els.certPopover.classList.remove('hidden');
    return;
  }

  els.certStatusTitle.textContent = '正在检查网站证书...';
  els.certHost.textContent = extractDomainLabel(tab.url) || tab.url;
  els.certProtoBadge.textContent = tab.url.startsWith('https://') ? 'HTTPS' : 'HTTP';
  els.certBody.innerHTML = '<div class="empty-state" style="padding:14px;">正在读取 SSL/TLS 数字证书信息...</div>';
  els.certPopover.classList.remove('hidden');

  const info = await api.inspectCert(tab.url);
  els.certProtoBadge.textContent = info.protocol || 'LOCAL';

  if (info.status === 'insecure') {
    els.certStatusTitle.textContent = '⚠️ 与此网站的连接不安全';
    els.certProtoBadge.className = 'tag-pill';
    els.certProtoBadge.style.color = 'var(--danger)';
    els.certBody.innerHTML = `
      <div class="cert-alert danger">
        此网站使用未加密的 <strong>HTTP</strong> 协议，你输入的密码或敏感信息可能被网络中的他人窃取。
      </div>
      <button id="btn-upgrade-https" class="btn-primary-sm" style="width:100%;">尝试升级为 HTTPS 安全访问</button>
    `;
    const upBtn = $('btn-upgrade-https');
    if (upBtn) {
      upBtn.addEventListener('click', () => {
        hideCertPopover();
        navigateActiveTab(tab.url.replace(/^http:\/\//i, 'https://'));
      });
    }
    return;
  }

  if (info.status === 'local') {
    els.certStatusTitle.textContent = '本地网络 / 内部页面';
    els.certProtoBadge.className = 'tag-pill';
    els.certBody.innerHTML = '<div class="cert-alert safe">当前访问的是本机或局域网地址，无需公网 SSL 证书。</div>';
    return;
  }

  if (info.status === 'error') {
    els.certStatusTitle.textContent = '无法读取数字证书详情';
    els.certProtoBadge.className = 'tag-pill';
    els.certBody.innerHTML = `<div class="cert-alert danger">${escapeHtml(info.message || '连接失败')}</div>`;
    return;
  }

  const isTrusted = info.status === 'secure';
  els.certStatusTitle.textContent = isTrusted ? '🔒 连接安全 · 证书有效' : '⚠️ 证书存在风险或不受信任';
  els.certProtoBadge.className = isTrusted ? 'tag-pill matched' : 'tag-pill';
  els.certProtoBadge.style.color = isTrusted ? '' : 'var(--danger)';

  const daysText =
    typeof info.daysRemaining === 'number'
      ? info.daysRemaining >= 0
        ? `（剩余 ${info.daysRemaining} 天）`
        : `（已过期 ${Math.abs(info.daysRemaining)} 天）`
      : '';

  els.certBody.innerHTML = `
    <div class="cert-alert ${isTrusted ? 'safe' : 'danger'}">
      ${
        isTrusted
          ? '你的信息（例如密码或表单数据）在发送到此网站时已通过加密传输保护。'
          : `此网站证书未通过系统信任验证：${escapeHtml(info.authError || '未知原因')}`
      }
    </div>
    <div class="cert-kv">
      <span class="cert-k">颁发给 (Subject)</span>
      <span class="cert-v">${escapeHtml(info.subjectCN)}${info.subjectO ? ` · ${escapeHtml(info.subjectO)}` : ''}</span>
    </div>
    <div class="cert-kv">
      <span class="cert-k">颁发机构 (Issuer)</span>
      <span class="cert-v">${escapeHtml(info.issuerCN || info.issuerO || '未知')}${info.issuerO && info.issuerCN ? ` (${escapeHtml(info.issuerO)})` : ''}</span>
    </div>
    <div class="cert-kv">
      <span class="cert-k">有效期限 ${escapeHtml(daysText)}</span>
      <span class="cert-v">${escapeHtml(info.validFrom)} 至 ${escapeHtml(info.validTo)}</span>
    </div>
    <div class="cert-kv">
      <span class="cert-k">SHA-256 证书指纹</span>
      <span class="cert-v mono">${escapeHtml(info.fingerprint256 || '--')}</span>
    </div>
    ${
      info.userTrusted
        ? '<button id="btn-revoke-cert-trust" class="btn-danger-soft" style="width:100%;margin-top:8px;">撤销对此站点自签名证书的信任</button>'
        : ''
    }
  `;
  const revokeBtn = $('btn-revoke-cert-trust');
  if (revokeBtn) {
    revokeBtn.addEventListener('click', async () => {
      await api.revokeCertTrust(info.host);
      state.certWarningHosts.delete(String(info.host || '').toLowerCase());
      hideCertPopover();
      updateNavControls();
      showToast(`已撤销对 ${info.host} 的证书信任`, 'success');
    });
  }
}

// ==================== 6. 恢复误关标签页 & 浏览历史 ====================
function reopenClosedTab() {
  if (state.closedTabs.length === 0) {
    showToast('没有可恢复的已关闭标签页');
    return;
  }
  const last = state.closedTabs.shift();
  createTab(last.url);
  showToast(`已恢复标签页：${last.title || extractDomainLabel(last.url)}`, 'success');
}

function formatTimeShort(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

async function renderHistoryList(query = '') {
  state.history = await api.listHistory(query);
  if (state.history.length === 0) {
    els.historyList.innerHTML = '<div class="empty-state">暂无浏览历史记录</div>';
    return;
  }
  els.historyList.innerHTML = '';
  for (const h of state.history.slice(0, 60)) {
    const el = document.createElement('div');
    el.className = 'history-item';
    el.innerHTML = `
      <div class="history-item-main">
        <div class="history-title">${escapeHtml(h.title || h.url)}</div>
        <div class="history-meta">
          <span class="history-url">${escapeHtml(extractDomainLabel(h.url) || h.url)}</span>
          <span>${formatTimeShort(h.visitedAt)}</span>
        </div>
      </div>
      <button class="history-del-btn" title="删除此条历史">✕</button>
    `;
    el.querySelector('.history-del-btn').addEventListener('click', async (e) => {
      e.stopPropagation();
      await api.deleteHistory(h.id);
      await renderHistoryList(els.historySearchInput.value);
    });
    el.addEventListener('click', () => {
      createTab(h.url);
      hideHistoryPopover();
    });
    els.historyList.appendChild(el);
  }
}

// ==================== 7. 当前网页二维码 ====================
async function toggleQrPopover() {
  const tab = getActiveTab();
  if (!tab || !tab.url) {
    showToast('请先打开一个网页再生成二维码');
    return;
  }
  const isHidden = els.qrPopover.classList.contains('hidden');
  closeAllPopovers();
  if (!isHidden) return;
  try {
    const dataUrl = await api.generateQrDataUrl(tab.url);
    els.qrImg.src = dataUrl;
    els.qrDomain.textContent = extractDomainLabel(tab.url) || tab.url;
    els.qrPopover.classList.remove('hidden');
  } catch (err) {
    showToast(`二维码生成失败：${err.message}`, 'error');
  }
}

// ==================== 8. 左右分屏浏览 (Split View) ====================
function ensureSplitWebview(initialUrl = 'https://www.bing.com') {
  if (state.splitWebview) return state.splitWebview;
  const wv = document.createElement('webview');
  wv.setAttribute('preload', state.webviewPreload);
  wv.setAttribute('allowpopups', 'true');
  wv.setAttribute('plugins', '');
  wv.setAttribute('partition', tab.partition || state.partition);
  wv.setAttribute('src', initialUrl);

  wv.addEventListener('did-fail-load', (e) => {
    // 忽略 -3 (ERR_ABORTED，通常是页面重定向或主动停止加载)
    if (!e.isMainFrame || e.errorCode === -3) return;
    showToast(`分屏网页加载失败 (${e.errorDescription || e.errorCode})`, 'error');
  });

  wv.addEventListener('did-navigate', (e) => {
    if (document.activeElement !== els.splitUrlInput) {
      els.splitUrlInput.value = e.url;
    }
  });
  wv.addEventListener('did-navigate-in-page', (e) => {
    if (document.activeElement !== els.splitUrlInput) {
      els.splitUrlInput.value = e.url;
    }
  });
  wv.addEventListener('ipc-message', (event) => {
    if (event.channel === 'vault:open-image' && event.args[0]?.src) {
      openImageViewer(event.args[0].src);
    }
  });

  els.splitWebviewHost.appendChild(wv);
  state.splitWebview = wv;
  els.splitUrlInput.value = initialUrl;
  return wv;
}

function toggleSplitView(forceState = null) {
  const next = forceState !== null ? forceState : !state.splitOpen;
  state.splitOpen = next;
  els.splitPane.classList.toggle('hidden', !next);
  els.splitResizer.classList.toggle('hidden', !next);
  els.btnSplitView.classList.toggle('active', next);
  if (next) {
    if (state.splitDisposeTimer) {
      clearTimeout(state.splitDisposeTimer);
      state.splitDisposeTimer = null;
    }
    ensureSplitWebview(els.splitUrlInput.value.trim() || 'https://www.bing.com');
    showToast('已开启左右分屏模式，可拖动中间分隔条调整宽度');
  } else if (state.splitWebview) {
    // 关闭分屏 30 秒后自动销毁后台副屏 webview 释放内存
    clearTimeout(state.splitDisposeTimer);
    state.splitDisposeTimer = setTimeout(() => {
      if (!state.splitOpen && state.splitWebview) {
        try {
          state.splitWebview.remove();
        } catch {}
        state.splitWebview = null;
      }
      state.splitDisposeTimer = null;
    }, 30000);
  }
}

// ==================== 9. 随手毛玻璃便签 ====================
function toggleNotesPanel(forceOpen = null) {
  const next = forceOpen !== null ? forceOpen : els.notesPanel.classList.contains('hidden');
  els.notesPanel.classList.toggle('hidden', !next);
  els.btnNotes.classList.toggle('active', next);
  if (next) els.notesTextarea.focus();
}

function scheduleSaveNotes() {
  els.notesStatus.textContent = '保存中...';
  if (els.opsMemoTextarea && els.opsMemoTextarea.value !== els.notesTextarea.value) {
    els.opsMemoTextarea.value = els.notesTextarea.value;
  }
  clearTimeout(state.notesSaveTimer);
  state.notesSaveTimer = setTimeout(async () => {
    await api.saveNotes(els.notesTextarea.value);
    els.notesStatus.textContent = '已本地加密同步';
  }, 300);
}

// ==================== 10. Spotlight 全局命令面板 (Ctrl+K) ====================
async function openSpotlight() {
  const active = getActiveTab();
  // 在首页工作空间按 Ctrl+K 直接聚焦大号命令中心搜索框
  if ((!active || !active.url) && els.newtabView && !els.newtabView.classList.contains('hidden') && els.newtabSearchInput) {
    closeAllPopovers();
    els.newtabSearchInput.focus();
    els.newtabSearchInput.select();
    renderOrbitCmdDropdown(els.newtabSearchInput.value);
    return;
  }
  closeAllPopovers();
  const [history, allAccounts] = await Promise.all([api.listHistory(''), api.listAccounts('')]);
  state.history = history;
  state.allAccounts = allAccounts;
  els.spotlightInput.value = '';
  els.spotlightModal.classList.remove('hidden');
  renderSpotlightResults('');
  els.spotlightInput.focus();
}

function closeSpotlight() {
  els.spotlightModal.classList.add('hidden');
}

function buildSpotlightItems(rawQuery) {
  const q = String(rawQuery || '').trim().toLowerCase();
  const items = [];

  // 0. 即时计算器 / 时间戳 / UUID / 单位换算 / Base64
  if (q && window.VaultInstantTools) {
    const instant = window.VaultInstantTools.evaluateInstantQuery(rawQuery);
    for (const r of instant) {
      items.push({
        type: 'instant',
        badge: r.badge,
        title: r.title,
        sub: r.sub,
        run: async () => {
          await api.copyText(r.copyValue);
          showToast(`已复制：${r.copyValue}`, 'success');
        }
      });
    }
  }

  // 0.5 匹配常用脚本库（回车直接复制脚本到剪贴板！）
  if (q && state.opsBoard && Array.isArray(state.opsBoard.snippets)) {
    for (const sn of state.opsBoard.snippets) {
      if (`${sn.title} ${sn.category || ''} ${sn.content} ${sn.note || ''}`.toLowerCase().includes(q)) {
        items.push({
          type: 'instant',
          badge: `脚本·${sn.category || 'Linux'}`,
          title: sn.title,
          sub: `${sn.content.replace(/\s+/g, ' ').slice(0, 68)} · 回车复制`,
          run: async () => {
            await api.copyText(sn.content);
            showToast(`已复制脚本：${sn.title}`, 'success');
          }
        });
      }
    }
  }

  // 0.6 匹配运维工作台文档与系统卡片
  if (state.opsBoard && Array.isArray(state.opsBoard.items)) {
    for (const op of state.opsBoard.items) {
      if (!q || `${op.title} ${op.url} ${op.group || ''} ${op.note || ''}`.toLowerCase().includes(q)) {
        items.push({
          type: 'bookmark',
          badge: `运维·${op.group || '文档'}`,
          title: op.title,
          sub: op.url,
          run: () => openBookmarkSmart(op.url)
        });
      }
    }
  }

  // 1. 匹配已保存账号（最高优先级：回车直达并填充！）
  const sourceAccounts = state.allAccounts.length ? state.allAccounts : state.accounts;
  for (const acc of sourceAccounts) {
    const text = `${acc.title} ${acc.domain} ${acc.username} ${acc.notes || ''}`.toLowerCase();
    if (!q || text.includes(q)) {
      items.push({
        type: 'account',
        badge: '账号直达',
        title: acc.title,
        sub: `${acc.username || '(无用户名)'} · ${acc.domain || acc.url}`,
        run: () => openAccountInNewTab(acc)
      });
    }
  }

  // 2. 匹配已打开标签页
  for (const tab of state.tabs) {
    if (!tab.url) continue;
    const text = `${tab.title} ${tab.url}`.toLowerCase();
    if (!q || text.includes(q)) {
      items.push({
        type: 'tab',
        badge: '标签页',
        title: tab.title || extractDomainLabel(tab.url),
        sub: tab.url,
        run: () => switchToTab(tab.id)
      });
    }
  }

  // 3. 匹配书签
  for (const bm of state.bookmarks) {
    const text = `${bm.title} ${bm.url} ${bm.folder || ''}`.toLowerCase();
    if (!q || text.includes(q)) {
      items.push({
        type: 'bookmark',
        badge: `书签·${bm.folder || '常用'}`,
        title: bm.title,
        sub: bm.url,
        run: () => openBookmarkSmart(bm.url)
      });
    }
  }

  // 4. 快捷指令
  const commands = [
    { title: '切换极简沉浸模式 (Zen Mode)', sub: '快捷键 Ctrl+Shift+Z · 隐藏顶栏与侧栏', kw: 'zen compact 沉浸 极简 专注 全屏', run: () => toggleZenMode() },
    { title: '打开 / 收起侧边 AI 快捷抽屉 (Web Panel)', sub: '快捷键 Ctrl+Shift+A · DeepSeek/翻译/传文件', kw: 'ai webpanel sidebar deepseek 侧边 抽屉 翻译', run: () => toggleWebPanelDrawer() },
    { title: '网页元素橡皮擦（永久隐藏烦人浮窗）', sub: '快捷键 Ctrl+Shift+E · 点选隐藏并按域名记忆', kw: 'zap boost erase 橡皮擦 去广告 隐藏 元素', run: () => toggleZapperMode() },
    { title: '开启沉浸式毛玻璃阅读模式', sub: '快捷键 Ctrl+Alt+R · 自动提取正文', kw: 'reader mode read 阅读 正文 排版', run: () => openReaderMode() },
    { title: '复制当前页 Markdown 链接 [标题](URL)', sub: '快捷键 Ctrl+Shift+C', kw: 'copy markdown link 复制 链接', run: () => copyCurrentPageLink(true) },
    { title: '导入 Google Authenticator (2FA 二维码)', sub: '纯本地离线解析导出二维码批量导入', kw: '2fa totp google authenticator 谷歌 验证器 二维码', run: () => openGaImportModal() },
    { title: '打开本地密码健康体检', sub: '排查弱密码与跨站重复密码', kw: 'health audit check 体检 弱密码 重复', run: () => openHealthModal() },
    { title: '切换左右分屏浏览', sub: '快捷键 Ctrl+\\', kw: 'split 分屏 双窗口', run: () => toggleSplitView() },
    { title: '一键网页截图', sub: '快捷键 Ctrl+Shift+S', kw: 'screenshot 截图', run: () => captureActiveTabScreenshot() },
    { title: '打开/收起随手便签', sub: '本地加密速记本', kw: 'notes 便签 笔记', run: () => toggleNotesPanel() },
    { title: '恢复刚关闭的标签页', sub: '快捷键 Ctrl+Shift+T', kw: 'reopen 恢复 标签', run: () => reopenClosedTab() },
    { title: '新增网站账号到密码库', sub: '手动录入本地加密账号', kw: 'add account 新增 密码', run: () => openAccountModal(null) },
    { title: '切换浅色 / 深色毛玻璃主题', sub: 'Apple 液态玻璃外观', kw: 'theme dark light 主题 浅色 深色', run: () => els.btnThemeToggle.click() },
    { title: '生成当前网页二维码', sub: '手机扫码续看', kw: 'qr 二维码 手机', run: () => toggleQrPopover() },
    { title: '清理浏览器缓存 / 历史 / Cookie', sub: '打开隐私与缓存清理中心', kw: 'clear cache cookie 清理 缓存 隐私 历史', run: () => openSettingsModal() }
  ];
  for (const cmd of commands) {
    if (!q || cmd.title.toLowerCase().includes(q) || cmd.kw.includes(q)) {
      items.push({ type: 'cmd', badge: '指令', title: cmd.title, sub: cmd.sub, run: cmd.run });
    }
  }

  // 5. 匹配历史记录
  for (const kb of ob.kbEntries || []) {
    if (q && `${kb.title} ${kb.category || ''} ${kb.content || ''}`.toLowerCase().includes(q)) {
      items.push({
        badge: kb.type === 'manual' ? '手册' : 'FAQ',
        kind: 'script',
        title: kb.title,
        sub: `${kb.category || ''} · ${(kb.content || '').replace(/\s+/g, ' ').slice(0, 48)}`,
        run: () => openKbModal(kb.id)
      });
    }
  }

  for (const ct of ob.contacts || []) {
    if (q && `${ct.org} ${ct.name || ''} ${ct.phone} ${ct.group || ''} ${ct.note || ''}`.toLowerCase().includes(q)) {
      items.push({
        badge: '电话',
        kind: 'tool',
        title: `${ct.org}${ct.name ? ` · ${ct.name}` : ''}`,
        sub: `${ct.phone}${ct.note ? ` · ${ct.note}` : ''}（回车复制）`,
        run: async () => {
          await api.copyText(ct.phone);
          showToast(`已复制 ${ct.org} 电话：${ct.phone}`, 'success');
        }
      });
    }
  }

  if (q) {
    for (const h of state.history.slice(0, 30)) {
      if (`${h.title} ${h.url}`.toLowerCase().includes(q)) {
        items.push({
          type: 'history',
          badge: '历史',
          title: h.title || h.url,
          sub: h.url,
          run: () => createTab(h.url)
        });
      }
    }
  }

  // 6. 直接访问或搜索输入内容
  if (rawQuery.trim()) {
    items.push({
      type: 'go',
      badge: '前往',
      title: `访问或搜索 “${rawQuery.trim()}”`,
      sub: '按 Enter 在当前标签页打开',
      run: () => navigateActiveTab(rawQuery.trim())
    });
  }

  return items.slice(0, 14);
}

function renderSpotlightResults(query) {
  state.spotlightItems = buildSpotlightItems(query);
  state.spotlightIndex = 0;
  updateSpotlightDOM();
}

function updateSpotlightDOM() {
  if (state.spotlightItems.length === 0) {
    els.spotlightResults.innerHTML = '<div class="empty-state">无匹配结果</div>';
    return;
  }
  els.spotlightResults.innerHTML = '';
  state.spotlightItems.forEach((item, idx) => {
    const el = document.createElement('div');
    el.className = `spotlight-item ${idx === state.spotlightIndex ? 'selected' : ''}`;
    el.innerHTML = `
      <span class="sp-badge ${item.type}">${escapeHtml(item.badge)}</span>
      <div class="sp-main">
        <div class="sp-title">${escapeHtml(item.title)}</div>
        <div class="sp-sub">${escapeHtml(item.sub)}</div>
      </div>
    `;
    el.addEventListener('click', () => {
      closeSpotlight();
      item.run();
    });
    el.addEventListener('mouseenter', () => {
      state.spotlightIndex = idx;
      els.spotlightResults.querySelectorAll('.spotlight-item').forEach((node, i) => {
        node.classList.toggle('selected', i === idx);
      });
    });
    els.spotlightResults.appendChild(el);
  });
}

// ==================== 1. 沉浸式毛玻璃图片查看器 ====================
function updateImageViewerTransform() {
  const iv = state.imageViewer;
  els.imageViewerImg.style.transform = `translate(${iv.tx}px, ${iv.ty}px) scale(${iv.scale * iv.flipX}, ${iv.scale}) rotate(${iv.rotate}deg)`;
  els.ivZoomLabel.textContent = `${Math.round(iv.scale * 100)}%`;
}

function openImageViewer(src) {
  if (!src) return;
  state.imageViewer = {
    open: true,
    src,
    scale: 1,
    rotate: 0,
    flipX: 1,
    tx: 0,
    ty: 0,
    dragging: false,
    startX: 0,
    startY: 0
  };
  els.imageViewerImg.src = src;
  updateImageViewerTransform();
  els.imageViewerModal.classList.remove('hidden');
}

function closeImageViewer() {
  state.imageViewer.open = false;
  els.imageViewerModal.classList.add('hidden');
  els.imageViewerImg.src = '';
}

// ==================== 2. 页内查找 (Ctrl+F) & 页面缩放 ====================
function openFindBar() {
  const tab = getActiveTab();
  if (!tab || !tab.webview || !tab.url) {
    showToast('当前页面不支持页内查找');
    return;
  }
  els.findBar.classList.remove('hidden');
  els.findInput.focus();
  els.findInput.select();
}

function closeFindBar() {
  if (els.findBar.classList.contains('hidden')) return;
  els.findBar.classList.add('hidden');
  els.findCount.textContent = '0/0';
  const tab = getActiveTab();
  if (tab?.webview) {
    try { tab.webview.stopFindInPage('clearSelection'); } catch {}
  }
}

function runFind(forward = true, findNext = false) {
  const tab = getActiveTab();
  const q = els.findInput.value;
  if (!tab?.webview) return;
  if (!q) {
    els.findCount.textContent = '0/0';
    try { tab.webview.stopFindInPage('clearSelection'); } catch {}
    return;
  }
  try {
    tab.webview.findInPage(q, { forward, findNext });
  } catch {}
}

function adjustTabZoom(delta) {
  const tab = getActiveTab();
  if (!tab || !tab.webview || !tab.url) return;
  const next = Math.min(3, Math.max(0.5, Math.round(((tab.zoomFactor || 1) + delta) * 10) / 10));
  tab.zoomFactor = next;
  try { tab.webview.setZoomFactor(next); } catch {}
  const host = getHostKey(tab.url);
  if (host) {
    state.sitePrefs[host] = { ...(state.sitePrefs[host] || {}), zoomFactor: next };
    api.setSitePref(host, { zoomFactor: next }).catch(() => {});
  }
  updateNavControls();
}

function resetTabZoom() {
  const tab = getActiveTab();
  if (!tab || !tab.webview || !tab.url) return;
  tab.zoomFactor = 1;
  try { tab.webview.setZoomFactor(1); } catch {}
  const host = getHostKey(tab.url);
  if (host) {
    if (state.sitePrefs[host]) delete state.sitePrefs[host].zoomFactor;
    api.setSitePref(host, { zoomFactor: 1 }).catch(() => {});
  }
  updateNavControls();
  showToast('已重置网页缩放为 100%');
}

// ==================== 3. 护眼暗黑模式 ====================
const DARK_READER_CSS = `
  html {
    filter: invert(0.91) hue-rotate(180deg) brightness(0.96) contrast(0.95) !important;
    background-color: #111318 !important;
  }
  img, video, picture, canvas, svg image, [style*="background-image"] {
    filter: invert(1) hue-rotate(180deg) !important;
  }
`;

async function applyDarkReaderToTab(tab, enable) {
  if (!tab?.webview) return;
  if (tab.darkCssKey) {
    try { await tab.webview.removeInsertedCSS(tab.darkCssKey); } catch {}
    tab.darkCssKey = null;
  }
  if (enable) {
    try {
      tab.darkCssKey = await tab.webview.insertCSS(DARK_READER_CSS);
    } catch {}
  }
}

// ==================== 4. 完整网页截图（区域框选 + 标注马赛克 + 可视区 + 长截图） ====================
function matchesShortcutCombo(e, comboStr) {
  const raw = String(comboStr || '').trim();
  if (!raw) return false;
  const parts = raw.split('+').map((s) => s.trim().toLowerCase()).filter(Boolean);
  if (parts.length === 0) return false;
  const needCtrl = parts.includes('ctrl') || parts.includes('control') || parts.includes('cmd') || parts.includes('command');
  const needShift = parts.includes('shift');
  const needAlt = parts.includes('alt') || parts.includes('option');
  const keyPart = parts.find((p) => !['ctrl', 'control', 'cmd', 'command', 'shift', 'alt', 'option'].includes(p)) || '';
  if (!keyPart) return false;
  const ctrl = Boolean(e.ctrlKey || e.metaKey);
  const shift = Boolean(e.shiftKey);
  const alt = Boolean(e.altKey);
  const key = String(e.key || '').toLowerCase();
  return ctrl === needCtrl && shift === needShift && alt === needAlt && key === keyPart;
}

function openScreenshotInStudio(dataUrl, initialMode = 'select') {
  if (!dataUrl || !window.OrbitScreenshotStudio) return;
  els.screenshotPreview.classList.add('hidden');
  window.OrbitScreenshotStudio.open({
    dataUrl,
    initialMode,
    onCopy: async ({ dataUrl: outUrl, width, height }) => {
      state.latestScreenshotDataUrl = outUrl;
      els.screenshotThumb.src = outUrl;
      els.screenshotPreview.classList.remove('hidden');
      await api.copyImageDataUrl(outUrl);
      showToast(`截图已完成 (${width}×${height}) 并复制到剪贴板`, 'success');
    },
    onSave: async ({ dataUrl: outUrl }) => {
      state.latestScreenshotDataUrl = outUrl;
      const res = await api.saveDataUrlPng({ dataUrl: outUrl });
      if (res && !res.canceled) {
        showToast('截图已保存为 PNG 文件', 'success');
      }
    }
  });
}

async function captureDesktopScreenshot(hideMainWindow = false) {
  hideScreenshotPopover();
  try {
    const res = await api.captureDesktop({ hideMainWindow });
    if (res && res.handledByOverlay) return;
    if (res && res.dataUrl) {
      openScreenshotInStudio(res.dataUrl, 'select');
    }
  } catch (err) {
    showToast(`桌面截图失败：${err.message}`, 'error');
  }
}

async function captureRegionScreenshot() {
  const tab = getActiveTab();
  if (!tab || !tab.webview || !tab.url) {
    return captureDesktopScreenshot(false);
  }
  hideScreenshotPopover();
  try {
    const wcId = tab.webview.getWebContentsId();
    const { dataUrl } = await api.captureWebview(wcId);
    openScreenshotInStudio(dataUrl, 'select');
  } catch (err) {
    showToast(`区域截图失败：${err.message}`, 'error');
  }
}

function triggerScreenshotByDefaultMode() {
  const act = (state.settings && state.settings.screenshotDefaultAction) || 'desktop';
  if (act === 'fullpage') return captureFullPageScreenshot();
  if (act === 'visible') return captureActiveTabScreenshot();
  if (act === 'region') return captureRegionScreenshot();
  return captureDesktopScreenshot(false);
}

function updateScreenshotMenuLabels() {
  if (els.ssMenuKbdRegion) {
    els.ssMenuKbdRegion.textContent = state.settings?.screenshotShortcut ?? 'Ctrl+Shift+X';
  }
  if (els.ssMenuKbdLong) {
    els.ssMenuKbdLong.textContent = state.settings?.screenshotLongShortcut ?? 'Ctrl+Shift+Q';
  }
}

function renderScreenshotShortcutReport(report) {
  if (!report) return;
  const applyStatus = (el, item) => {
    if (!el || !item) return;
    if (!item.combo) {
      el.classList.add('hidden');
      el.textContent = '';
      return;
    }
    el.classList.remove('hidden', 'is-ok', 'is-conflict');
    if (item.conflict) {
      el.classList.add('is-conflict');
      el.textContent = `⚠️ 冲突：${item.reason}`;
    } else {
      el.classList.add('is-ok');
      el.textContent = `✓ 已生效（无系统或内置快捷键冲突）`;
    }
  };
  applyStatus(els.ssShortcutStatus, report.region);
  applyStatus(els.ssLongShortcutStatus, report.long);
}

async function captureActiveTabScreenshot() {
  const tab = getActiveTab();
  if (!tab || !tab.webview || !tab.url) {
    showToast('请先打开一个网页再截图');
    return;
  }
  try {
    const wcId = tab.webview.getWebContentsId();
    const { dataUrl } = await api.captureWebview(wcId);
    state.latestScreenshotDataUrl = dataUrl;
    els.screenshotThumb.src = dataUrl;
    els.screenshotPreview.classList.remove('hidden');
    await api.copyImageDataUrl(dataUrl);
    showToast('截图已捕获并复制到剪贴板', 'success');
  } catch (err) {
    showToast(`截图失败：${err.message}`, 'error');
  }
}

// ==================== 5. 下载管理器 ====================
function formatBytes(bytes) {
  if (!bytes || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let idx = 0;
  let val = bytes;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx++;
  }
  return `${val.toFixed(idx === 0 ? 0 : 1)} ${units[idx]}`;
}

function handleDownloadUpdated(item) {
  const idx = state.downloads.findIndex((d) => d.id === item.id);
  if (idx !== -1) state.downloads[idx] = item;
  else state.downloads.unshift(item);

  const hasActive = state.downloads.some((d) => d.state === 'progressing');
  els.downloadsDot.classList.toggle('hidden', state.downloads.length === 0);
  els.downloadsDot.classList.toggle('done', !hasActive && state.downloads.length > 0);

  if (item.state === 'completed') {
    showToast(`下载完成：${item.filename}`, 'success');
  }
  renderDownloadsList();
}

function renderDownloadsList() {
  if (state.downloads.length === 0) {
    els.downloadsList.innerHTML = '<div class="empty-state">暂无下载记录</div>';
    return;
  }
  els.downloadsList.innerHTML = '';
  for (const dl of state.downloads) {
    const pct = dl.totalBytes > 0 ? Math.min(100, Math.round((dl.receivedBytes / dl.totalBytes) * 100)) : dl.state === 'completed' ? 100 : 0;
    const statusMap = {
      progressing: `${pct}% · ${formatBytes(dl.receivedBytes)} / ${dl.totalBytes ? formatBytes(dl.totalBytes) : '未知'}`,
      completed: `已完成 · ${formatBytes(dl.totalBytes || dl.receivedBytes)}`,
      cancelled: '已取消',
      interrupted: '下载中断'
    };

    const el = document.createElement('div');
    el.className = 'download-item';
    el.innerHTML = `
      <div class="dl-head">
        <span class="dl-name" title="${escapeHtml(dl.filename)}">${escapeHtml(dl.filename)}</span>
      </div>
      <div class="dl-progress-track">
        <div class="dl-progress-bar ${dl.state === 'completed' ? 'completed' : ''}" style="width: ${pct}%"></div>
      </div>
      <div class="dl-meta">
        <span>${escapeHtml(statusMap[dl.state] || dl.state)}</span>
      </div>
      <div class="dl-actions">
        ${
          dl.state === 'progressing'
            ? '<button class="mini-btn danger" data-act="cancel">取消下载</button>'
            : dl.state === 'completed'
            ? '<button class="mini-btn primary" data-act="open">打开文件</button><button class="mini-btn" data-act="folder">打开文件夹</button>'
            : ''
        }
      </div>
    `;

    const cancelBtn = el.querySelector('[data-act="cancel"]');
    if (cancelBtn) cancelBtn.addEventListener('click', () => api.cancelDownload(dl.id));
    const openBtn = el.querySelector('[data-act="open"]');
    if (openBtn) openBtn.addEventListener('click', () => api.openDownloadedFile(dl.savePath));
    const folderBtn = el.querySelector('[data-act="folder"]');
    if (folderBtn) folderBtn.addEventListener('click', () => api.showDownloadInFolder(dl.savePath));

    els.downloadsList.appendChild(el);
  }
}

// ==================== 事件绑定 ====================
function bindEvents() {
  // 窗口控制
  els.winMin.addEventListener('click', () => api.minimize());
  els.winMax.addEventListener('click', () => api.toggleMaximize());
  els.winClose.addEventListener('click', () => api.close());
  api.onMaximizedChanged((isMax) => {
    document.body.classList.toggle('is-maximized', isMax);
    els.winMax.innerHTML = isMax
      ? '<svg viewBox="0 0 12 12" fill="none"><rect x="3.2" y="1.8" width="6.8" height="6.8" rx="1.2" stroke="currentColor" stroke-width="1.15"/><path d="M8.2 8.6V9.4C8.2 9.95 7.75 10.4 7.2 10.4H2.6C2.05 10.4 1.6 9.95 1.6 9.4V4.8C1.6 4.25 2.05 3.8 2.6 3.8H3.2" stroke="currentColor" stroke-width="1.15"/></svg>'
      : '<svg viewBox="0 0 12 12" fill="none"><rect x="2.2" y="2.2" width="7.6" height="7.6" rx="1.4" stroke="currentColor" stroke-width="1.2"/></svg>';
  });

  window.addEventListener('blur', () => {
    document.body.classList.add('is-blurred');
    closeAllPopovers();
    hideAllBookmarkFlyouts();
  });
  window.addEventListener('focus', () => document.body.classList.remove('is-blurred'));

  // 主进程发来的新标签页/搜索/图片查看/下载/证书警告/安全锁/标签右键事件
  api.onOpenNewTab((payload) => {
    if (createTabFromOpenRequest(payload) && payload?.background) showToast('已在后台新标签页打开链接', 'info');
  });
  api.onSearchText((text) => createTab(resolveNavigationInput(text)));
  api.onOpenImageViewer((url) => openImageViewer(url));
  api.onPeekLink((url) => openPeekModal(url));
  api.onAdBlockStats(({ wcId, count }) => {
    if (wcId) {
      state.adBlockCounts.set(wcId, count);
      const tab = getActiveTab();
      try {
        if (tab?.webview && tab.webview.getWebContentsId() === wcId) {
          updateAdBlockUI();
        }
      } catch {}
    }
  });
  api.onDownloadUpdated((item) => handleDownloadUpdated(item));
  api.onCertWarning(({ host }) => {
    if (host) {
      state.certWarningHosts.add(String(host).toLowerCase());
      updateNavControls();
    }
  });
  api.onVaultLockChanged((payload) => {
    applyVaultLockState(payload);
    if (payload && payload.hasPassword && !payload.unlocked) {
      if (els.accPassword) els.accPassword.type = 'password';
      if (els.accountModal && !els.accountModal.classList.contains('hidden')) {
        closeAccountModal();
      }
    }
    refreshVaultData();
  });
  api.onRequestUnlockFill(({ accountId, wcId }) => {
    openVaultLockModal('auto', async () => {
      const result = await api.fillAccount({ wcId, accountId, autoSubmit: false });
      if (!result?.ok) showToast(result?.message || '账号填充失败', 'error');
    });
  });
  api.onTabContextAction(({ tabId, action }) => {
    const idx = state.tabs.findIndex((t) => t.id === tabId);
    if (idx === -1) return;
    const target = state.tabs[idx];
    if (action === 'toggle-pin') {
      togglePinTab(tabId);
    } else if (action === 'reload') {
      if (target.hibernated && target.url) {
        target.hibernated = false;
        ensureTabWebview(target, target.url);
      } else if (target.webview) {
        target.webview.reload();
      }
    } else if (action === 'duplicate' && target.url) {
      createTab(target.url);
    } else if (action === 'toggle-mute' && target.webview) {
      target.isMuted = !target.isMuted;
      target.webview.setAudioMuted(target.isMuted);
      renderTabs();
      showToast(target.isMuted ? '已静音该标签页' : '已恢复标签页声音');
    } else if (action === 'hibernate' && target.id !== state.activeTabId && !target.pinned && target.webview && target.url) {
      try { target.webview.remove(); } catch {}
      target.webview = null;
      target.hibernated = true;
      target.isLoading = false;
      renderTabs();
      showToast('已休眠该标签页释放内存');
    } else if (action === 'close-others') {
      const ids = state.tabs.filter((t) => t.id !== tabId && !t.pinned).map((t) => t.id);
      ids.forEach((id) => closeTab(id));
    } else if (action === 'close-right') {
      const ids = state.tabs.slice(idx + 1).filter((t) => !t.pinned).map((t) => t.id);
      ids.forEach((id) => closeTab(id));
    } else if (action === 'close' && !target.pinned) {
      closeTab(tabId);
    }
  });
  api.onClipToNotes(({ text, title }) => {
    const stamp = formatTimeShort(Date.now());
    const prefix = els.notesTextarea.value.trim() ? '\n\n' : '';
    els.notesTextarea.value += `${prefix}[${stamp} · ${title || '网页摘抄'}]\n${text.trim()}`;
    scheduleSaveNotes();
    toggleNotesPanel(true);
    showToast('已摘抄到随手便签', 'success');
  });

  // 响应从 webview 内部转发出来的全局快捷键
  api.onShortcut((action) => {
    if (action && action.startsWith('tab-')) {
      const num = Number(action.slice(4));
      if (num >= 1 && num <= 9) switchTabByIndex(num);
      return;
    }
    switch (action) {
      case 'next-tab':
        switchTabByOffset(1);
        break;
      case 'prev-tab':
        switchTabByOffset(-1);
        break;
      case 'copy-md-link':
        copyCurrentPageLink(true);
        break;
      case 'reader-mode':
        if (state.readerOpen) closeReaderMode();
        else openReaderMode();
        break;
      case 'toggle-zen-mode':
        toggleZenMode();
        break;
      case 'toggle-zapper':
        toggleZapperMode();
        break;
      case 'toggle-webpanel':
        toggleWebPanelDrawer();
        break;
      case 'notify-copied-md':
        showToast('已复制页面 Markdown 链接', 'success');
        break;
      case 'go-back': {
        const tab = getActiveTab();
        if (tab?.webview?.canGoBack()) tab.webview.goBack();
        break;
      }
      case 'go-forward': {
        const tab = getActiveTab();
        if (tab?.webview?.canGoForward()) tab.webview.goForward();
        break;
      }
      case 'new-tab':
        openNewTabBySetting();
        break;
      case 'close-tab':
        if (state.activeTabId) closeTab(state.activeTabId);
        break;
      case 'reopen-tab':
        reopenClosedTab();
        break;
      case 'focus-address':
        els.addressInput.focus();
        els.addressInput.select();
        break;
      case 'reload': {
        reloadActiveTab();
        break;
      }
      case 'find':
        openFindBar();
        break;
      case 'spotlight':
        openSpotlight();
        break;
      case 'history':
        els.btnHistory.click();
        break;
      case 'toggle-bookmarks':
        els.btnToggleBookmarks.click();
        break;
      case 'toggle-vault':
        els.btnToggleVault.click();
        break;
      case 'toggle-split':
        toggleSplitView();
        break;
      case 'screenshot':
        triggerScreenshotByDefaultMode();
        break;
      case 'screenshot-fullpage':
        captureFullPageScreenshot();
        break;
      case 'print':
        printActiveTab();
        break;
      case 'new-incognito':
        api.openIncognitoWindow();
        break;
      case 'zoom-in':
        adjustTabZoom(0.1);
        break;
      case 'zoom-out':
        adjustTabZoom(-0.1);
        break;
      case 'zoom-reset':
        resetTabZoom();
        break;
    }
  });

  // 标签与导航（点击 + 按设置打开空白新标签页 / 工作空间 / 自定义网址）
  els.btnNewTab.addEventListener('click', () => openNewTabBySetting());
  if (els.blankTabForm && els.blankTabInput) {
    els.blankTabForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const val = els.blankTabInput.value.trim();
      if (!val) return;
      navigateActiveTab(val);
    });
  }
  if (els.btnBlankBackHome) {
    els.btnBlankBackHome.addEventListener('click', () => showWorkspaceHome());
  }
  if (els.btnErrRetry) {
    els.btnErrRetry.addEventListener('click', () => reloadActiveTab());
  }
  if (els.btnErrBack) {
    els.btnErrBack.addEventListener('click', () => {
      const tab = getActiveTab();
      if (tab?.webview?.canGoBack()) {
        startTabLoadingOverlay(tab);
        tab.webview.goBack();
      }
    });
  }
  if (els.btnErrCopyUrl) {
    els.btnErrCopyUrl.addEventListener('click', async () => {
      const tab = getActiveTab();
      const target = (tab && (tab.loadError?.url || tab.url)) || '';
      if (!target) return;
      await api.copyText(target);
      showToast('已复制失败网址', 'success');
    });
  }
  if (els.btnErrHome) {
    els.btnErrHome.addEventListener('click', () => showWorkspaceHome());
  }
  els.btnBack.addEventListener('click', () => {
    const tab = getActiveTab();
    if (tab?.webview?.canGoBack()) tab.webview.goBack();
  });
  els.btnForward.addEventListener('click', () => {
    const tab = getActiveTab();
    if (tab?.webview?.canGoForward()) tab.webview.goForward();
  });
  els.btnReload.addEventListener('click', () => {
    const tab = getActiveTab();
    if (!tab?.webview) return;
    if (tab.isLoading) {
      tab.isInitialLoading = false;
      clearTimeout(tab.loadingGuardTimer);
      updateOrbitLoadingOverlay();
      tab.webview.stop();
    } else {
      reloadActiveTab();
    }
  });
  els.btnHome.addEventListener('click', () => {
    showWorkspaceHome();
  });

  // 地址栏（支持实时书签/历史/账号下拉联想）
  els.addressInput.addEventListener('input', (e) => {
    renderAddressSuggestions(e.target.value);
  });
  els.addressInput.addEventListener('keydown', (e) => {
    if (!els.addressSuggestions.classList.contains('hidden') && state.addressSuggestions.length > 0) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        state.addressSugIndex = (state.addressSugIndex + 1) % state.addressSuggestions.length;
        els.addressSuggestions.querySelectorAll('.addr-sug-item').forEach((n, i) => {
          n.classList.toggle('selected', i === state.addressSugIndex);
        });
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        state.addressSugIndex =
          (state.addressSugIndex - 1 + state.addressSuggestions.length) % state.addressSuggestions.length;
        els.addressSuggestions.querySelectorAll('.addr-sug-item').forEach((n, i) => {
          n.classList.toggle('selected', i === state.addressSugIndex);
        });
        return;
      }
      if (e.key === 'Escape') {
        hideAddressSuggestions();
        return;
      }
    }
    if (e.key === 'Enter') {
      if (state.addressSugIndex >= 0 && state.addressSuggestions[state.addressSugIndex]) {
        const chosen = state.addressSuggestions[state.addressSugIndex];
        hideAddressSuggestions();
        chosen.run();
      } else {
        hideAddressSuggestions();
        if (e.altKey) {
          const targetUrl = resolveNavigationInput(els.addressInput.value);
          if (targetUrl) createTab(targetUrl);
        } else {
          navigateActiveTab(els.addressInput.value);
        }
      }
      els.addressInput.blur();
    }
  });
  els.addressInput.addEventListener('focus', async () => {
    els.addressInput.select();
    if (!state.history.length) {
      state.history = await api.listHistory('').catch(() => []);
    }
  });
  els.addressInput.addEventListener('blur', () => {
    setTimeout(hideAddressSuggestions, 150);
  });

  // 新标签页运维搜索框（实时过滤下方文档和脚本，回车直达网址或联网搜索）
  els.newtabSearchInput.addEventListener('input', (e) => {
    state.opsSearchQuery = e.target.value;
    renderOpsGroupsAndCards();
    renderOpsSnippets();
  });
  els.newtabSearchForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const val = els.newtabSearchInput.value.trim();
    if (!val) return;
    els.newtabSearchInput.value = '';
    state.opsSearchQuery = '';
    renderOpsGroupsAndCards();
    renderOpsSnippets();
    navigateActiveTab(val);
  });

  // 运维工作台交互事件
  if (els.btnOpsAddGroup) els.btnOpsAddGroup.addEventListener('click', () => openOpsGroupModal('create'));
  if (els.btnOpsBulk) els.btnOpsBulk.addEventListener('click', openOpsBulkModal);
  if (els.btnOpsAddItem) els.btnOpsAddItem.addEventListener('click', () => openOpsItemModal(null));
  if (els.btnCloseOpsItem) els.btnCloseOpsItem.addEventListener('click', closeOpsItemModal);
  if (els.btnCancelOpsItem) els.btnCancelOpsItem.addEventListener('click', closeOpsItemModal);
  if (els.opsItemForm) {
    els.opsItemForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      await api.saveOpsItem({
        id: els.opsItemId.value || undefined,
        title: els.opsItemTitle.value.trim(),
        url: els.opsItemUrl.value.trim(),
        group: els.opsItemGroup.value.trim(),
        note: els.opsItemNote.value.trim()
      });
      closeOpsItemModal();
      await refreshOpsBoard();
      showToast('运维卡片已保存', 'success');
    });
  }

  if (els.btnCloseOpsBulk) els.btnCloseOpsBulk.addEventListener('click', closeOpsBulkModal);
  if (els.btnCancelOpsBulk) els.btnCancelOpsBulk.addEventListener('click', closeOpsBulkModal);
  if (els.opsBulkForm) {
    els.opsBulkForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const raw = els.opsBulkText.value.trim();
      if (!raw) return;
      const res = await api.bulkImportOpsText(raw, els.opsBulkGroup.value.trim());
      closeOpsBulkModal();
      await refreshOpsBoard();
      showToast(`批量导入完成：新增 ${res.added} 张卡片${res.updated ? `，更新 ${res.updated} 张` : ''}`, 'success');
    });
  }

  if (els.opsTodoForm) {
    els.opsTodoForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const text = els.opsTodoInput.value.trim();
      if (!text) return;
      els.opsTodoInput.value = '';
      await api.addOpsTodo(text);
      await refreshOpsBoard();
    });
  }
  if (els.btnOpsClearDone) {
    els.btnOpsClearDone.addEventListener('click', async () => {
      await api.clearDoneOpsTodos();
      await refreshOpsBoard();
      showToast('已清空已完成待办');
    });
  }

  if (els.btnOpsAddSnippet) els.btnOpsAddSnippet.addEventListener('click', () => openOpsSnippetModal(null));
  if (els.btnCloseOpsSnippet) els.btnCloseOpsSnippet.addEventListener('click', closeOpsSnippetModal);
  if (els.btnCancelOpsSnippet) els.btnCancelOpsSnippet.addEventListener('click', closeOpsSnippetModal);
  if (els.opsSnippetSearch) {
    els.opsSnippetSearch.addEventListener('input', (e) => {
      state.opsSnippetQuery = e.target.value;
      renderOpsSnippets();
    });
  }
  if (els.opsSnippetForm) {
    els.opsSnippetForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      await api.saveOpsSnippet({
        id: els.opsSnippetId.value || undefined,
        title: els.opsSnippetTitle.value.trim(),
        category: els.opsSnippetCat.value.trim() || 'Linux',
        content: els.opsSnippetContent.value,
        note: els.opsSnippetNote.value.trim()
      });
      closeOpsSnippetModal();
      await refreshOpsBoard();
      showToast('常用脚本已保存', 'success');
    });
  }

  // 运维快捷工具箱 & KPI 点击 & 速记双向同步
  if (els.opsKpiVaultBtn) els.opsKpiVaultBtn.addEventListener('click', requestOpenVaultDrawer);
  const runChinaIdConvert = async (rawId) => {
    if (!els.opsCidrResult || !window.OrbitToolbox) return;
    const res = window.OrbitToolbox.convertOrVerifyChinaId(rawId);
    els.opsCidrResult.classList.remove('hidden');
    if (!res.ok) {
      els.opsCidrResult.textContent = `✕ ${res.error}`;
      els.opsCidrResult.dataset.copyVal = '';
      return;
    }
    if (res.mode === 'convert15to18') {
      await api.copyText(res.id18);
      els.opsCidrResult.textContent = [
        `二代 18 位身份证号：${res.id18}（已自动复制）`,
        `出生日期：${res.birth}　性别：${res.gender}　校验码：${res.checkDigit}（GB 11643-1999）`
      ].join('\n');
      els.opsCidrResult.dataset.copyVal = res.id18;
      els.opsCidrResult.style.cursor = 'pointer';
      showToast(`已转换为 18 位并复制：${res.id18}`, 'success');
    } else {
      const statusText = res.valid ? '✓ 校验码正确' : `✕ ${res.error}`;
      els.opsCidrResult.textContent = [
        `18 位身份证校验：${statusText}`,
        `标准号码：${res.id18}　出生日期：${res.birth}　性别：${res.gender}（点击可复制）`
      ].join('\n');
      els.opsCidrResult.dataset.copyVal = res.id18;
      els.opsCidrResult.style.cursor = 'pointer';
    }
  };

  if (els.btnOpsIdConvert && els.opsCidrInput) {
    els.btnOpsIdConvert.addEventListener('click', () => {
      const val = els.opsCidrInput.value.trim();
      if (/^\d{15}$/.test(val) || /^\d{17}[\dXx]$/.test(val)) {
        runChinaIdConvert(val);
      } else {
        els.opsCidrInput.placeholder = '请粘贴 15 位一代身份证号（如 441302880512123）后按回车立即转为 18 位';
        els.opsCidrInput.focus();
        els.opsCidrInput.select();
        showToast('请在下框粘贴 15 位一代身份证号并回车，即可自动转为 18 位', 'info');
      }
    });
  }
  if (els.btnOpsCopyUuid) {
    els.btnOpsCopyUuid.addEventListener('click', async () => {
      const id = crypto.randomUUID();
      await api.copyText(id);
      showToast(`已复制 UUID：${id}`, 'success');
    });
  }
  if (els.btnOpsCopyPw) {
    els.btnOpsCopyPw.addEventListener('click', async () => {
      const pw = generateStrongPassword(16);
      await api.copySecret(pw, 30);
      showToast('已生成 16 位强密码并复制（30 秒后清空剪贴板）', 'success');
    });
  }
  const runOpsIpOrToolLookup = async (forcePublicSelf = false) => {
    if (!els.opsCidrInput || !els.opsCidrResult) return;
    const raw = forcePublicSelf ? '' : els.opsCidrInput.value.trim();

    // 优先识别：15 位一代身份证转 18 位 / 18 位二代身份证校验
    if (raw && (/^\d{15}$/.test(raw) || /^\d{17}[\dXx]$/.test(raw))) {
      await runChinaIdConvert(raw);
      return;
    }

    // 若输入了 CIDR 掩码（如 10.253.234.190/24）或时间戳/日期，保留本地秒算
    const isCidrWithMask = /^(\d{1,3}\.){3}\d{1,3}\/\d{1,2}$/.test(raw);
    const isTsOrDate =
      /^\d{10,13}$/.test(raw) || /^\d{4}[-/]\d{1,2}[-/]\d{1,2}(\s+\d{1,2}:\d{1,2}(:\d{1,2})?)?$/.test(raw);
    if (raw && (isCidrWithMask || isTsOrDate)) {
      els.opsCidrResult.textContent = calculateCidrOrInstant(raw);
      els.opsCidrResult.dataset.copyVal = '';
      els.opsCidrResult.classList.remove('hidden');
      return;
    }

    // 权威 IP 归属地 / 运营商 / ASN 查询（留空查本机公网 IP）
    els.opsCidrResult.textContent = raw ? `正在查询「${raw}」权威归属地与 ASN…` : '正在查询本机公网出口 IP 与归属地…';
    els.opsCidrResult.classList.remove('hidden');
    try {
      const res = await api.lookupIpInfo(raw);
      if (!res || !res.ok) {
        els.opsCidrResult.textContent = `✕ ${(res && res.error) || '查询失败'}`;
        els.opsCidrResult.dataset.copyVal = '';
        return;
      }
      const head = res.resolvedFrom ? `IP：${res.ip}（解析自 ${res.resolvedFrom}）` : `IP：${res.ip}`;
      const lines = [
        `${head}　归属地：${res.location}`,
        `运营商：${res.isp}${res.asn ? `　ASN：${res.asn}` : ''}`,
        `权威数据源：${res.source}（点击此处可复制 IP）`
      ];
      els.opsCidrResult.textContent = lines.join('\n');
      els.opsCidrResult.dataset.copyVal = res.ip || '';
      els.opsCidrResult.style.cursor = 'pointer';
    } catch (err) {
      els.opsCidrResult.textContent = `✕ 查询异常：${err.message || '网络不可用'}`;
    }
  };

  if (els.btnOpsFocusCidr && els.opsCidrInput) {
    els.btnOpsFocusCidr.addEventListener('click', () => {
      const val = els.opsCidrInput.value.trim();
      const looksLikeId = /^\d{15}$/.test(val) || /^\d{17}[\dXx]$/.test(val);
      runOpsIpOrToolLookup(!val || looksLikeId);
      els.opsCidrInput.focus();
    });
  }
  if (els.opsCidrInput && els.opsCidrResult) {
    els.opsCidrInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        runOpsIpOrToolLookup(false);
      }
    });
    els.opsCidrResult.addEventListener('click', async () => {
      const val = els.opsCidrResult.dataset.copyVal;
      if (val) {
        await api.copyText(val);
        showToast(`已复制：${val}`, 'success');
      }
    });
  }
  if (els.btnOpsCidrCalc) {
    els.btnOpsCidrCalc.addEventListener('click', () => runOpsIpOrToolLookup(false));
  }
  const updateMemoCharCount = () => {
    if (els.opsMemoChars && els.opsMemoTextarea) {
      els.opsMemoChars.textContent = `${els.opsMemoTextarea.value.length} 字`;
    }
  };
  if (els.opsMemoTextarea) {
    els.opsMemoTextarea.addEventListener('input', () => {
      els.notesTextarea.value = els.opsMemoTextarea.value;
      updateMemoCharCount();
      scheduleSaveNotes();
    });
    updateMemoCharCount();
  }
  if (els.btnOpsMemoCopy) {
    els.btnOpsMemoCopy.addEventListener('click', async () => {
      await api.copyText(els.opsMemoTextarea.value);
      showToast('已复制全部运维速记', 'success');
    });
  }

  // 左侧悬浮书签条切换与悬停卡片事件
  els.btnToggleBookmarks.addEventListener('click', async () => {
    const active = getActiveTab();
    const isHome = !active || !active.url;
    const open = els.bookmarksSidebar.classList.toggle('open');
    els.btnToggleBookmarks.classList.toggle('active', open);
    hideAllBookmarkFlyouts();
    if (isHome) {
      state.homeBookmarksOpen = open;
    } else {
      state.settings = await api.updateSettings({ bookmarksSidebarOpen: open });
    }
  });
  els.btnAddBookmark.addEventListener('click', () => openBookmarkModal(null));
  els.btnAddFolder.addEventListener('click', () => openFolderModal('create'));
  els.btnCloseFolderModal.addEventListener('click', closeFolderModal);
  els.btnCancelFolder.addEventListener('click', closeFolderModal);
  els.folderForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const clean = els.folderNameInput.value.trim();
    if (!clean) return;
    if (folderModalMode === 'create') {
      if (clean === '常用') {
        showToast('「常用」已存在，直接平铺在上方');
        closeFolderModal();
        return;
      }
      await api.createBookmarkFolder(clean);
      saveBookmarkIcon(clean);
      closeFolderModal();
      await refreshBookmarks();
      showToast(`已新建分组文件夹「${clean}」`, 'success');
    } else if (folderModalMode === 'rename' && folderRenameTarget) {
      if (clean !== folderRenameTarget) {
        if (!await api.renameBookmarkFolder(folderRenameTarget, clean)) return showToast('分组改名失败','error');
      }
      saveBookmarkIcon(clean, folderRenameTarget);
      closeFolderModal();
      await refreshBookmarks();
      showToast('分组已保存','success');
    } else if (folderModalMode === 'ops-create') {
      await api.addOpsGroup(clean);
      closeFolderModal();
      await refreshOpsBoard();
      showToast(`已新建运维分组「${clean}」`, 'success');
    } else if (folderModalMode === 'ops-rename' && opsGroupRenameTarget) {
      if (clean !== opsGroupRenameTarget) {
        await api.renameOpsGroup(opsGroupRenameTarget, clean);
        await refreshOpsBoard();
        showToast(`运维分组已重命名为「${clean}」`, 'success');
      }
      closeFolderModal();
    } else if (folderModalMode === 'snippet-cat-create') {
      await api.addOpsSnippetCategory(clean);
      closeFolderModal();
      state.opsSnippetCat = clean;
      await refreshOpsBoard();
      showToast(`已新建脚本分类「${clean}」`, 'success');
    } else if (folderModalMode === 'snippet-cat-rename' && snippetCatRenameTarget) {
      if (clean !== snippetCatRenameTarget) {
        await api.renameOpsSnippetCategory(snippetCatRenameTarget, clean);
        state.opsSnippetCat = clean;
        await refreshOpsBoard();
        showToast(`脚本分类已重命名为「${clean}」`, 'success');
      }
      closeFolderModal();
    }
  });
  els.bmHoverCard.addEventListener('mouseenter', () => clearTimeout(hoverCardHideTimer));
  els.bmHoverCard.addEventListener('mouseleave', scheduleHideBookmarkHoverCard);
  els.bmFolderCard.addEventListener('mouseenter', () => clearTimeout(hoverCardHideTimer));
  els.bmFolderCard.addEventListener('mouseleave', scheduleHideBookmarkHoverCard);
  els.btnFcOpenAll.addEventListener('click', () => {
    const folder = hoveredFolderName;
    if (!folder) return;
    const list = state.bookmarks.filter((b) => (b.folder || '常用') === folder);
    hideAllBookmarkFlyouts();
    if (list.length === 0) {
      showToast('该分组暂无书签');
      return;
    }
    list.forEach((bm, idx) => createTab(bm.url, { background: idx > 0 }));
    showToast(`已一键打开「${folder}」分组的全部 ${list.length} 个网页`, 'success');
  });
  els.btnFcAdd.addEventListener('click', () => {
    const folder = hoveredFolderName || '常用';
    hideAllBookmarkFlyouts();
    openBookmarkModal(null, folder);
  });
  els.btnFcRename.addEventListener('click', () => {
    const oldName = hoveredFolderName;
    if (!oldName) return;
    hideAllBookmarkFlyouts();
    openFolderModal('rename', oldName);
  });
  els.btnFcDel.addEventListener('click', async () => {
    const target = hoveredFolderName;
    if (!target) return;
    hideAllBookmarkFlyouts();
    const ok = await showConfirm(
      `确定要删除分组「${target}」吗？（组内书签会自动安全移回「常用」，不会丢失）`,
      '删除书签分组'
    );
    if (!ok) return;
    const res = await api.deleteBookmarkFolder(target);
    saveBookmarkIcon('', target);
    await refreshBookmarks();
    showToast(res.moved > 0 ? `已删除分组，${res.moved} 个书签已移回「常用」` : `已删除分组「${target}」`);
  });
  els.btnHcOpen.addEventListener('click', () => {
    if (!hoveredBookmark) return;
    openBookmarkSmart(hoveredBookmark);
    els.bmHoverCard.classList.add('hidden');
  });
  els.btnHcContainer?.addEventListener('click', () => {
    if (!hoveredBookmark) return;
    openBookmarkSmart(hoveredBookmark, { forceContainer: true });
    els.bmHoverCard.classList.add('hidden');
  });
  els.btnHcNewtab?.addEventListener('click', () => {
    if (!hoveredBookmark) return;
    createTab(hoveredBookmark.url);
    els.bmHoverCard.classList.add('hidden');
  });
  els.btnHcEdit.addEventListener('click', () => {
    if (!hoveredBookmark) return;
    const bm = hoveredBookmark;
    els.bmHoverCard.classList.add('hidden');
    openBookmarkModal(bm);
  });
  els.btnHcDel.addEventListener('click', async () => {
    if (!hoveredBookmark) return;
    const bm = hoveredBookmark;
    els.bmHoverCard.classList.add('hidden');
    await api.removeBookmark(bm.id);
    await refreshBookmarks();
    showToast('已删除书签');
  });
  els.btnCloseBookmarkModal.addEventListener('click', closeBookmarkModal);
  els.btnCancelBookmark.addEventListener('click', closeBookmarkModal);
  els.bookmarkForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    await api.addBookmark({
      id: els.bmId.value || undefined,
      title: els.bmTitle.value,
      url: els.bmUrl.value,
      folder: els.bmFolder.value || '常用',
      openInContainer: Boolean(els.bmOpenContainer && els.bmOpenContainer.checked)
    });
    closeBookmarkModal();
    await refreshBookmarks();
    showToast('书签已保存', 'success');
  });

  // 书签按钮（地址栏星标：支持选择分组与原地新建分组）
  const bmPop = $('bookmark-popover');
  const bmPopHeading = $('bm-pop-heading');
  const bmPopForm = $('bm-pop-form');
  const bmPopTitle = $('bm-pop-title');
  const bmPopFolder = $('bm-pop-folder');
  const bmPopContainer = $('bm-pop-container');
  const bmPopNewBtn = $('btn-bm-pop-new-folder');
  const bmPopNewRow = $('bm-pop-new-folder-row');
  const bmPopNewInput = $('bm-pop-new-folder-input');
  const bmPopCreateBtn = $('btn-bm-pop-create-folder');
  const bmPopRemoveBtn = $('btn-bm-pop-remove');
  const bmPopCancelBtn = $('btn-bm-pop-cancel');
  let bmPopTargetTab = null;
  let bmPopEditingId = '';

  const populateBookmarkPopoverFolders = (selectedFolder = '常用') => {
    if (!bmPopFolder) return;
    const fromBookmarks = state.bookmarks.map((b) => (b.folder || '常用').trim()).filter(Boolean);
    const allFolders = [...new Set(['常用', ...(state.bookmarkFolders || []), ...fromBookmarks])];
    bmPopFolder.innerHTML = allFolders
      .map((f) => `<option value="${escapeHtml(f)}">${escapeHtml(f)}</option>`)
      .join('');
    bmPopFolder.value = allFolders.includes(selectedFolder) ? selectedFolder : '常用';
  };

  const openBookmarkPopover = () => {
    const tab = getActiveTab();
    if (!tab || !tab.url) {
      showToast('请先打开一个网页再收藏', 'error');
      return;
    }
    bmPopTargetTab = tab;
    const existing = state.bookmarks.find((b) => b.url === tab.url) || null;
    bmPopEditingId = existing ? existing.id : '';
    if (bmPopHeading) bmPopHeading.textContent = existing ? '编辑收藏' : '收藏此网页';
    if (bmPopTitle) bmPopTitle.value = (existing && existing.title) || tab.title || extractDomainLabel(tab.url) || '';
    populateBookmarkPopoverFolders((existing && existing.folder) || '常用');
    if (bmPopContainer) bmPopContainer.checked = existing ? Boolean(existing.openInContainer) : Boolean(tab.containerId);
    if (bmPopNewRow) bmPopNewRow.classList.add('hidden');
    if (bmPopNewInput) bmPopNewInput.value = '';
    if (bmPopRemoveBtn) bmPopRemoveBtn.classList.toggle('hidden', !existing);
    if (bmPop) {
      bmPop.classList.remove('hidden');
      setTimeout(() => bmPopTitle && bmPopTitle.select(), 30);
    }
  };

  const createFolderInlineInPopover = async () => {
    const name = (bmPopNewInput?.value || '').trim().slice(0, 20);
    if (!name) {
      showToast('请输入新分组名称', 'error');
      return;
    }
    await api.createBookmarkFolder(name);
    await refreshBookmarks();
    populateBookmarkPopoverFolders(name);
    if (bmPopNewInput) bmPopNewInput.value = '';
    if (bmPopNewRow) bmPopNewRow.classList.add('hidden');
    showToast(`已新建分组「${name}」`, 'success');
  };

  els.btnBookmark.addEventListener('click', (e) => {
    e.stopPropagation();
    const isHidden = !bmPop || bmPop.classList.contains('hidden');
    closeAllPopovers();
    if (isHidden) {
      openBookmarkPopover();
    }
  });

  bmPopNewBtn?.addEventListener('click', () => {
    if (!bmPopNewRow) return;
    bmPopNewRow.classList.toggle('hidden');
    if (!bmPopNewRow.classList.contains('hidden')) {
      bmPopNewInput?.focus();
    }
  });

  bmPopCreateBtn?.addEventListener('click', createFolderInlineInPopover);
  bmPopNewInput?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      createFolderInlineInPopover();
    }
  });

  bmPopCancelBtn?.addEventListener('click', () => {
    bmPop?.classList.add('hidden');
  });

  bmPopRemoveBtn?.addEventListener('click', async () => {
    if (!bmPopTargetTab || !bmPopTargetTab.url) return;
    await api.removeBookmark(bmPopEditingId || bmPopTargetTab.url);
    bmPop?.classList.add('hidden');
    await refreshBookmarks();
    showToast('已移除该收藏', 'success');
  });

  bmPopForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!bmPopTargetTab || !bmPopTargetTab.url) return;
    const title = (bmPopTitle?.value || '').trim() || bmPopTargetTab.title || extractDomainLabel(bmPopTargetTab.url);
    const folder = (bmPopFolder?.value || '常用').trim() || '常用';
    await api.addBookmark({
      id: bmPopEditingId || undefined,
      title,
      url: bmPopTargetTab.url,
      folder,
      openInContainer: Boolean(bmPopContainer && bmPopContainer.checked)
    });
    bmPop?.classList.add('hidden');
    await refreshBookmarks();
    showToast(`已收藏到「${folder}」分组`, 'success');
  });

  // 当前站点账号下拉
  els.btnSiteVault.addEventListener('click', (e) => {
    e.stopPropagation();
    const isHidden = els.siteVaultPopover.classList.contains('hidden');
    closeAllPopovers();
    if (isHidden) {
      state.sitePopoverQuery = '';
      if (els.popoverSearchInput) els.popoverSearchInput.value = '';
      renderSitePopover();
      els.siteVaultPopover.classList.remove('hidden');
      if (els.popoverSearchInput && state.matchedAccounts.length > 1) {
        setTimeout(() => els.popoverSearchInput.focus(), 20);
      }
    }
  });
  if (els.popoverSearchInput) {
    els.popoverSearchInput.addEventListener('input', () => {
      state.sitePopoverQuery = els.popoverSearchInput.value;
      renderSitePopover();
    });
    els.popoverSearchInput.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        if (els.popoverSearchInput.value) {
          state.sitePopoverQuery = '';
          els.popoverSearchInput.value = '';
          renderSitePopover();
        } else {
          hideSitePopover();
        }
      } else if (e.key === 'Enter') {
        const q = String(state.sitePopoverQuery || '').trim();
        if (!q) return;
        const fillBtns = els.popoverList.querySelectorAll('.popover-acc-card:not(.is-other-port) [data-act="fill"]');
        if (fillBtns.length === 1) {
          e.preventDefault();
          fillBtns[0].click();
        }
      }
    });
  }
  if (els.btnPopoverSearchClear) {
    els.btnPopoverSearchClear.addEventListener('click', (e) => {
      e.stopPropagation();
      state.sitePopoverQuery = '';
      if (els.popoverSearchInput) {
        els.popoverSearchInput.value = '';
        els.popoverSearchInput.focus();
      }
      renderSitePopover();
    });
  }
  els.btnPopoverGen.addEventListener('click', openStrongPwModal);
  els.btnPopoverAdd.addEventListener('click', () => openAccountModal(null));
  document.addEventListener('click', (e) => {
    if (!els.siteVaultPopover.contains(e.target) && !els.btnSiteVault.contains(e.target)) {
      hideSitePopover();
    }
    if (bmPop && !bmPop.contains(e.target) && !els.btnBookmark.contains(e.target)) {
      bmPop.classList.add('hidden');
    }
    if (!els.downloadsPopover.contains(e.target) && !els.btnDownloads.contains(e.target)) {
      hideDownloadsPopover();
    }
    if (!els.historyPopover.contains(e.target) && !els.btnHistory.contains(e.target)) {
      hideHistoryPopover();
    }
    if (!els.qrPopover.contains(e.target) && !els.btnQr.contains(e.target)) {
      hideQrPopover();
    }
    if (!els.certPopover.contains(e.target) && !els.securityIcon.contains(e.target)) {
      hideCertPopover();
    }
    if (!els.autoRefreshPopover.contains(e.target) && !els.btnAutoRefresh.contains(e.target)) {
      hideAutoRefreshPopover();
    }
    if (!els.screenshotPopover.contains(e.target) && !els.btnScreenshot.contains(e.target)) {
      hideScreenshotPopover();
    }
    if (!els.addressSuggestions.contains(e.target) && e.target !== els.addressInput) {
      hideAddressSuggestions();
    }
    if (els.adblockPopover && !els.adblockPopover.contains(e.target) && !els.btnAdblock.contains(e.target)) {
      els.adblockPopover.classList.add('hidden');
    }
    if (els.workspacePopover && !els.workspacePopover.contains(e.target) && !els.btnWorkspaceSwitch.contains(e.target)) {
      els.workspacePopover.classList.add('hidden');
    }
  });

  // 点击左上角 ORBIT 图标直接返回固定「工作空间」主页
  if (els.btnBrandHome) {
    els.btnBrandHome.addEventListener('click', () => {
      closeAllPopovers();
      goToWorkspaceHome();
    });
  }
  if (els.btnWsGoHome) {
    els.btnWsGoHome.addEventListener('click', () => {
      els.workspacePopover.classList.add('hidden');
      goToWorkspaceHome();
    });
  }

  // 多工作区事件：在网页标签页时点击「工作空间」主体直接回主页，点 ▾ 或已在主页时弹出切换菜单
  if (els.btnWorkspaceSwitch) {
    els.btnWorkspaceSwitch.addEventListener('click', (e) => {
      e.stopPropagation();
      const clickedCaret = Boolean(e.target.closest('.ws-caret'));
      if (!clickedCaret && state.activeTabId !== null) {
        showWorkspaceHome();
        return;
      }
      const isHidden = els.workspacePopover.classList.contains('hidden');
      closeAllPopovers();
      if (isHidden) {
        renderWorkspaceUI();
        els.workspacePopover.classList.remove('hidden');
      }
    });
  }
  if (els.wsAddForm) {
    els.wsAddForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const name = els.wsNewName.value.trim();
      const icon = els.wsNewIcon.value.trim() || '✨';
      if (!name) return;
      const created = await api.addWorkspace({ name, icon });
      if (created) {
        state.workspaces = await api.listWorkspaces();
        els.wsNewName.value = '';
        els.workspacePopover.classList.add('hidden');
        switchWorkspace(created.id);
      }
    });
  }

  // 沉浸模式顶部悬停唤出事件
  const titlebarEl = $('titlebar');
  const navbarEl = $('navbar');
  if (els.zenHoverTrigger) els.zenHoverTrigger.addEventListener('mouseenter', revealZenBars);
  if (titlebarEl) {
    titlebarEl.addEventListener('mouseenter', revealZenBars);
    titlebarEl.addEventListener('mouseleave', scheduleHideZenBars);
  }
  if (navbarEl) {
    navbarEl.addEventListener('mouseenter', revealZenBars);
    navbarEl.addEventListener('mouseleave', scheduleHideZenBars);
  }

  // 侧边 Web Panel 快捷抽屉事件
  if (els.btnWebpanel) els.btnWebpanel.addEventListener('click', () => toggleWebPanelDrawer());
  if (els.btnWpClose) els.btnWpClose.addEventListener('click', () => toggleWebPanelDrawer(false));
  if (els.btnWpAdd) els.btnWpAdd.addEventListener('click', openWebPanelModal);
  if (els.btnCloseWpModal) els.btnCloseWpModal.addEventListener('click', closeWebPanelModal);
  if (els.btnCancelWpModal) els.btnCancelWpModal.addEventListener('click', closeWebPanelModal);
  if (els.btnWpReload) {
    els.btnWpReload.addEventListener('click', () => {
      const wv = state.webPanelViews.get(state.activeWebPanelId);
      if (wv) wv.reload();
    });
  }
  if (els.btnWpOpenTab) {
    els.btnWpOpenTab.addEventListener('click', () => {
      const panel = state.webPanels.find((p) => p.id === state.activeWebPanelId);
      const wv = state.webPanelViews.get(state.activeWebPanelId);
      const targetUrl = (wv && wv.getURL && wv.getURL()) || (panel && panel.url);
      if (targetUrl) {
        toggleWebPanelDrawer(false);
        createTab(targetUrl);
      }
    });
  }
  if (els.webpanelForm) {
    els.webpanelForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const saved = await api.saveWebPanel({
        title: els.wpTitle.value.trim(),
        url: els.wpUrl.value.trim(),
        icon: els.wpIcon.value.trim() || '✨'
      });
      if (saved) {
        state.webPanels = await api.listWebPanels();
        closeWebPanelModal();
        selectWebPanel(saved.id);
        showToast(`已添加侧边面板「${saved.title}」`, 'success');
      }
    });
  }

  // 元素橡皮擦按钮事件
  if (els.btnToggleZapper) {
    els.btnToggleZapper.addEventListener('click', () => toggleZapperMode());
  }
  if (els.btnClearZapper) {
    els.btnClearZapper.addEventListener('click', async () => {
      const tab = getActiveTab();
      const host = tab && tab.url ? getHostKey(tab.url) : '';
      if (!host) return;
      await api.clearZappedSelectors(host);
      delete state.zappedSelectors[host];
      applyZappedToTab(tab);
      updateAdBlockUI();
      if (tab.webview) tab.webview.reload();
      showToast(`已恢复 ${host} 所有被隐藏的元素`, 'success');
    });
  }

  // 广告拦截盾牌、阅读模式与 Peek 小窗事件
  if (els.btnAdblock) {
    els.btnAdblock.addEventListener('click', (e) => {
      e.stopPropagation();
      const isHidden = els.adblockPopover.classList.contains('hidden');
      closeAllPopovers();
      if (isHidden) {
        updateAdBlockUI();
        els.adblockPopover.classList.remove('hidden');
      }
    });
  }
  if (els.chkAdblockGlobal) {
    els.chkAdblockGlobal.addEventListener('change', async () => {
      const enabled = els.chkAdblockGlobal.checked;
      state.settings = await api.updateSettings({ adBlockEnabled: enabled });
      state.adBlockConfig = await api.getAdBlockConfig();
      updateAdBlockUI();
      showToast(enabled ? '已全局开启广告与追踪器拦截' : '已暂停全局广告拦截');
    });
  }
  if (els.btnAdblockWhitelist) {
    els.btnAdblockWhitelist.addEventListener('click', async () => {
      const tab = getActiveTab();
      const host = tab && tab.url ? getHostKey(tab.url) : '';
      if (!host) return;
      state.adBlockConfig = await api.toggleAdBlockWhitelist(host);
      updateAdBlockUI();
      if (tab.webview) tab.webview.reload();
      const inList = state.adBlockConfig.whitelist.includes(host);
      showToast(inList ? `已将 ${host} 加入白名单并刷新` : `已恢复对 ${host} 的广告拦截并刷新`, 'success');
    });
  }

  if (els.btnReaderMode) els.btnReaderMode.addEventListener('click', openReaderMode);
  if (els.btnReaderClose) els.btnReaderClose.addEventListener('click', closeReaderMode);
  if (els.readerFontDec) {
    els.readerFontDec.addEventListener('click', () => {
      state.readerFontSize = Math.max(14, state.readerFontSize - 2);
      els.readerArticle.style.fontSize = `${state.readerFontSize}px`;
    });
  }
  if (els.readerFontInc) {
    els.readerFontInc.addEventListener('click', () => {
      state.readerFontSize = Math.min(26, state.readerFontSize + 2);
      els.readerArticle.style.fontSize = `${state.readerFontSize}px`;
    });
  }
  if (els.readerThemeDark) {
    els.readerThemeDark.addEventListener('click', () => {
      state.readerTheme = 'dark';
      els.readerOverlay.setAttribute('data-reader-theme', 'dark');
    });
  }
  if (els.readerThemeSepia) {
    els.readerThemeSepia.addEventListener('click', () => {
      state.readerTheme = 'sepia';
      els.readerOverlay.setAttribute('data-reader-theme', 'sepia');
    });
  }
  if (els.readerThemeLight) {
    els.readerThemeLight.addEventListener('click', () => {
      state.readerTheme = 'light';
      els.readerOverlay.setAttribute('data-reader-theme', 'light');
    });
  }
  if (els.btnReaderCopyMd) {
    els.btnReaderCopyMd.addEventListener('click', async () => {
      if (!state.readerMarkdown) return;
      await api.copyText(state.readerMarkdown);
      showToast('已复制文章正文为 Markdown', 'success');
    });
  }

  if (els.btnPeekClose) els.btnPeekClose.addEventListener('click', closePeekModal);
  bindBackdropClose(els.peekModal, closePeekModal);
  if (els.peekBack) {
    els.peekBack.addEventListener('click', () => {
      if (state.peekWebview?.canGoBack()) state.peekWebview.goBack();
    });
  }
  if (els.peekReload) {
    els.peekReload.addEventListener('click', () => {
      if (state.peekWebview) state.peekWebview.reload();
    });
  }
  if (els.btnPeekExpand) {
    els.btnPeekExpand.addEventListener('click', () => {
      const targetUrl = state.peekUrl;
      closePeekModal();
      if (targetUrl) createTab(targetUrl);
    });
  }

  // 自动刷新按钮与菜单事件
  els.btnAutoRefresh.addEventListener('click', (e) => {
    e.stopPropagation();
    const isHidden = els.autoRefreshPopover.classList.contains('hidden');
    closeAllPopovers();
    if (isHidden) {
      const tab = getActiveTab();
      if (!tab || !tab.webview || !tab.url) { showToast('请先打开网页'); return; }
      autoRefreshTargetTabId = tab.id;
      els.arCustomMin.value = String(tab.autoRefreshMin || 10);
      const target = $('ar-target-tab');
      if (target) { target.textContent = tab.title || tab.url; target.title = tab.url; }
      updateAutoRefreshUI();
      els.autoRefreshPopover.classList.remove('hidden');
    }
  });
  els.btnArOff.addEventListener('click', () => setActiveTabAutoRefresh(0));
  els.autoRefreshPopover.querySelectorAll('[data-ar-min]').forEach((btn) => {
    btn.addEventListener('click', () => setActiveTabAutoRefresh(Number(btn.getAttribute('data-ar-min'))));
  });
  els.btnArApply.addEventListener('click', () => {
    const val = Number(els.arCustomMin.value);
    if (!Number.isFinite(val) || val < 1 || val > 120) {
      showToast('请输入 1 到 120 分钟之间的数值', 'error');
      return;
    }
    setActiveTabAutoRefresh(val);
  });

  // 安全状态与数字证书查看
  els.securityIcon.addEventListener('click', (e) => {
    e.stopPropagation();
    toggleCertPopover();
  });

  // 复制链接、二维码、Spotlight、分屏、随手便签、浏览历史按钮
  if (els.btnCopyLink) {
    els.btnCopyLink.addEventListener('click', (e) => {
      copyCurrentPageLink(Boolean(e.shiftKey));
    });
  }
  // 容器隔离标签选择菜单
  const btnContainerTab = $('btn-container-tab');
  const containerPopover = $('container-popover');
  if (btnContainerTab && containerPopover) {
    btnContainerTab.addEventListener('click', (e) => {
      e.stopPropagation();
      const isHidden = containerPopover.classList.contains('hidden');
      closeAllPopovers();
      if (isHidden) {
        const rect = btnContainerTab.getBoundingClientRect();
        const left = Math.min(Math.max(12, rect.left), Math.max(12, window.innerWidth - 270));
        containerPopover.style.left = `${Math.round(left)}px`;
        containerPopover.classList.remove('hidden');
      }
    });
    containerPopover.querySelectorAll('[data-container-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const cid = btn.getAttribute('data-container-id') || 'temp';
        const useCur = btn.getAttribute('data-use-current') === '1';
        const curTab = getActiveTab();
        const targetUrl = useCur && curTab && curTab.url ? curTab.url : '';
        containerPopover.classList.add('hidden');
        createTab(targetUrl, { containerId: cid });
        showToast('已在「独立多开容器」中打开标签页（登录态完全隔离）', 'success');
      });
    });
    const fanPanelEl = $('container-fan-panel');
    if (fanPanelEl) {
      fanPanelEl.addEventListener('mouseenter', () => {
        cancelContainerFanTimers();
      });
      fanPanelEl.addEventListener('mouseleave', () => {
        scheduleHideContainerFan();
      });
    }
    document.addEventListener('click', (e) => {
      if (!containerPopover.contains(e.target) && !btnContainerTab.contains(e.target)) {
        containerPopover.classList.add('hidden');
      }
      const fanPanel = $('container-fan-panel');
      if (fanPanel && !fanPanel.classList.contains('hidden') && !fanPanel.contains(e.target) && !e.target.closest?.('.tab-container-stack')) {
        fanPanel.classList.add('hidden');
      }
    });
    $('btn-cfan-close')?.addEventListener('click', () => $('container-fan-panel')?.classList.add('hidden'));
    $('btn-cfan-add-one')?.addEventListener('click', () => {
      const containerTabs = getContainerTabs();
      const refTab = containerTabs.find((t) => t.id === state.activeTabId) || containerTabs[containerTabs.length - 1] || getActiveTab();
      const targetUrl = refTab && refTab.url ? refTab.url : '';
      createTab(targetUrl, { containerId: 'temp' });
      renderContainerFanPanel();
      showToast('已新增 1 个独立多开容器（互不串号）', 'success');
    });
    window.addEventListener('keydown', (e) => {
      const fanPanel = $('container-fan-panel');
      if (!fanPanel || fanPanel.classList.contains('hidden')) return;
      if (document.activeElement && ['INPUT', 'TEXTAREA'].includes(document.activeElement.tagName)) return;
      if (e.key === 'Escape') {
        fanPanel.classList.add('hidden');
        return;
      }
      if (!e.ctrlKey && !e.altKey && !e.metaKey && e.key >= '1' && e.key <= '9') {
        const idx = Number(e.key) - 1;
        const containerTabs = getContainerTabs();
        if (containerTabs[idx]) {
          e.preventDefault();
          selectContainerTab(containerTabs[idx].id);
        }
      }
    });
  }
  els.btnQr.addEventListener('click', (e) => {
    e.stopPropagation();
    toggleQrPopover();
  });
  els.btnQrCopyUrl.addEventListener('click', async () => {
    const tab = getActiveTab();
    if (tab?.url) {
      await api.copyText(tab.url);
      showToast('已复制当前网址', 'success');
    }
  });

  els.btnSpotlight.addEventListener('click', openSpotlight);
  bindBackdropClose(els.spotlightModal, closeSpotlight);
  els.spotlightInput.addEventListener('input', (e) => renderSpotlightResults(e.target.value));
  els.spotlightInput.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (state.spotlightItems.length > 0) {
        state.spotlightIndex = (state.spotlightIndex + 1) % state.spotlightItems.length;
        updateSpotlightDOM();
      }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (state.spotlightItems.length > 0) {
        state.spotlightIndex = (state.spotlightIndex - 1 + state.spotlightItems.length) % state.spotlightItems.length;
        updateSpotlightDOM();
      }
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const chosen = state.spotlightItems[state.spotlightIndex];
      if (chosen) {
        closeSpotlight();
        chosen.run();
      }
    } else if (e.key === 'Escape') {
      closeSpotlight();
    }
  });

  // 分屏控制与拖拽调宽
  els.btnSplitView.addEventListener('click', () => toggleSplitView());
  els.btnSplitClose.addEventListener('click', () => toggleSplitView(false));
  els.btnSplitBack.addEventListener('click', () => {
    if (state.splitWebview?.canGoBack()) state.splitWebview.goBack();
  });
  els.btnSplitReload.addEventListener('click', () => {
    if (state.splitWebview) state.splitWebview.reload();
  });
  els.splitUrlInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      const target = resolveNavigationInput(els.splitUrlInput.value);
      if (target && state.splitWebview) {
        state.splitWebview.loadURL(target);
        els.splitUrlInput.blur();
      }
    }
  });
  let resizingSplit = false;
  els.splitResizer.addEventListener('mousedown', () => {
    resizingSplit = true;
    els.splitResizer.classList.add('dragging');
    document.querySelectorAll('webview').forEach((w) => (w.style.pointerEvents = 'none'));
  });
  window.addEventListener('mousemove', (e) => {
    if (!resizingSplit) return;
    const stageRect = $('browser-stage').getBoundingClientRect();
    const rightWidth = Math.max(260, Math.min(stageRect.width - 260, stageRect.right - e.clientX));
    els.splitPane.style.width = `${rightWidth}px`;
  });
  window.addEventListener('mouseup', () => {
    if (!resizingSplit) return;
    resizingSplit = false;
    els.splitResizer.classList.remove('dragging');
    document.querySelectorAll('webview').forEach((w) => (w.style.pointerEvents = ''));
  });

  // 随手便签事件
  els.btnNotes.addEventListener('click', () => toggleNotesPanel());
  els.btnNotesClose.addEventListener('click', () => toggleNotesPanel(false));
  els.notesTextarea.addEventListener('input', scheduleSaveNotes);
  els.btnNotesCopy.addEventListener('click', async () => {
    await api.copyText(els.notesTextarea.value);
    showToast('已复制全部便签内容', 'success');
  });
  els.btnNotesClear.addEventListener('click', async () => {
    if (!els.notesTextarea.value) return;
    const ok = await showConfirm('确定要清空随手便签吗？', '清空便签');
    if (ok) {
      els.notesTextarea.value = '';
      await api.saveNotes('');
      showToast('已清空便签');
    }
  });

  // 浏览历史面板事件
  els.btnHistory.addEventListener('click', async (e) => {
    e.stopPropagation();
    const isHidden = els.historyPopover.classList.contains('hidden');
    closeAllPopovers();
    if (isHidden) {
      els.historySearchInput.value = '';
      await renderHistoryList('');
      els.historyPopover.classList.remove('hidden');
      els.historySearchInput.focus();
    }
  });
  els.historySearchInput.addEventListener('input', (e) => renderHistoryList(e.target.value));
  els.btnClearHistory.addEventListener('click', async () => {
    const ok = await showConfirm('确定要清空所有浏览历史记录吗？', '清空浏览历史');
    if (ok) {
      await api.clearHistory();
      await renderHistoryList('');
      showToast('已清空浏览历史');
    }
  });

  // 缩放控件（- / 100% / +）、护眼暗黑、截图、下载管理按钮
  els.btnZoomOut.addEventListener('click', () => adjustTabZoom(-0.1));
  els.btnZoomPill.addEventListener('click', resetTabZoom);
  els.btnZoomIn.addEventListener('click', () => adjustTabZoom(0.1));
  els.btnPageDark.addEventListener('click', async () => {
    const tab = getActiveTab();
    if (!tab || !tab.webview || !tab.url) {
      showToast('请先打开一个网页再开启护眼暗黑模式');
      return;
    }
    tab.darkReader = !tab.darkReader;
    await applyDarkReaderToTab(tab, tab.darkReader);
    const host = getHostKey(tab.url);
    if (host) {
      state.sitePrefs[host] = { ...(state.sitePrefs[host] || {}), darkReader: tab.darkReader };
      api.setSitePref(host, { darkReader: tab.darkReader }).catch(() => {});
    }
    updateNavControls();
    showToast(tab.darkReader ? '已为当前域名开启护眼暗黑模式（已自动记忆）' : '已关闭当前域名护眼暗黑模式');
  });
  els.btnIncognito.addEventListener('click', () => api.openIncognitoWindow());
  els.btnPrint.addEventListener('click', printActiveTab);
  els.btnScreenshot.addEventListener('click', (e) => {
    e.stopPropagation();
    const isHidden = els.screenshotPopover.classList.contains('hidden');
    closeAllPopovers();
    if (isHidden) {
      updateScreenshotMenuLabels();
      els.screenshotPopover.classList.remove('hidden');
    }
  });
  els.btnSsRegion?.addEventListener('click', () => captureDesktopScreenshot(false));
  els.btnSsHideCapture?.addEventListener('click', () => captureDesktopScreenshot(true));
  els.btnSsVisible.addEventListener('click', () => {
    hideScreenshotPopover();
    captureActiveTabScreenshot();
  });
  els.btnSsFullpage.addEventListener('click', captureFullPageScreenshot);
  els.btnSsOpenDir?.addEventListener('click', async () => {
    hideScreenshotPopover();
    if (api.openScreenshotsDir) await api.openScreenshotsDir();
  });
  els.btnSsSettings?.addEventListener('click', () => {
    hideScreenshotPopover();
    openSettingsModal();
    setTimeout(() => {
      document.querySelector('[data-settings-tab="browsing"]')?.click();
      els.settingScreenshotShortcut?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 60);
  });
  if (api.onGlobalDesktopCapture) {
    api.onGlobalDesktopCapture((payload) => {
      if (!payload || !payload.dataUrl) return;
      if (payload.copiedOnly) {
        state.latestScreenshotDataUrl = payload.dataUrl;
        els.screenshotThumb.src = payload.dataUrl;
        els.screenshotPreview.classList.remove('hidden');
        showToast(`桌面截图已复制到剪贴板 (${payload.width}×${payload.height})`, 'success');
      } else {
        openScreenshotInStudio(payload.dataUrl, 'select');
      }
    });
  }
  els.btnDownloads.addEventListener('click', async (e) => {
    e.stopPropagation();
    const isHidden = els.downloadsPopover.classList.contains('hidden');
    closeAllPopovers();
    if (isHidden) {
      if (!state.isIncognito && api.listDownloads) {
        try {
          const persisted = await api.listDownloads();
          const active = state.downloads.filter((d) => d.state === 'progressing');
          const activeIds = new Set(active.map((d) => d.id));
          state.downloads = [...active, ...(Array.isArray(persisted) ? persisted.filter((d) => !activeIds.has(d.id)) : [])];
        } catch {}
      }
      renderDownloadsList();
      els.downloadsPopover.classList.remove('hidden');
    }
  });
  $('btn-dl-open-dir')?.addEventListener('click', async () => {
    if (api.openDownloadDir) await api.openDownloadDir();
  });
  $('btn-dl-set-dir')?.addEventListener('click', () => {
    els.downloadsPopover.classList.add('hidden');
    openSettingsModal('browsing');
  });
  $('btn-pick-download-dir')?.addEventListener('click', async () => {
    if (!api.pickDownloadDir) return;
    const res = await api.pickDownloadDir();
    if (res && !res.canceled && res.dir) {
      state.settings.downloadDir = res.dir;
      if ($('setting-download-dir')) $('setting-download-dir').value = res.dir;
      showToast(`已设置下载目录：${res.dir}`, 'success');
    }
  });
  $('btn-open-download-dir')?.addEventListener('click', async () => {
    if (api.openDownloadDir) await api.openDownloadDir();
  });
  $('btn-reset-download-dir')?.addEventListener('click', async () => {
    state.settings = await api.updateSettings({ downloadDir: '' });
    await refreshDownloadDirSettingUI();
    showToast('已恢复为系统默认下载目录', 'success');
  });
  $('setting-ask-download')?.addEventListener('change', async (e) => {
    state.settings = await api.updateSettings({ askDownloadLocation: Boolean(e.target.checked) });
    showToast(e.target.checked ? '已开启：每次下载前询问保存位置' : '已关闭：下载文件自动保存到默认文件夹', 'success');
  });
  els.btnClearDownloads.addEventListener('click', async () => {
    state.downloads = state.downloads.filter((d) => d.state === 'progressing');
    if (!state.isIncognito) {
      await api.clearDownloadsHistory().catch(() => {});
    }
    els.downloadsDot.classList.toggle('hidden', state.downloads.length === 0);
    renderDownloadsList();
  });

  // 页内查找条事件
  els.findInput.addEventListener('input', () => runFind(true, false));
  els.findInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      runFind(!e.shiftKey, true);
    } else if (e.key === 'Escape') {
      closeFindBar();
    }
  });
  els.btnFindPrev.addEventListener('click', () => runFind(false, true));
  els.btnFindNext.addEventListener('click', () => runFind(true, true));
  els.btnFindClose.addEventListener('click', closeFindBar);

  // 截图预览卡片事件
  els.btnSsClose.addEventListener('click', () => els.screenshotPreview.classList.add('hidden'));
  els.btnSsEdit?.addEventListener('click', () => {
    if (!state.latestScreenshotDataUrl) return;
    openScreenshotInStudio(state.latestScreenshotDataUrl, 'annotate');
  });
  els.btnSsCopy.addEventListener('click', async () => {
    if (!state.latestScreenshotDataUrl) return;
    await api.copyImageDataUrl(state.latestScreenshotDataUrl);
    showToast('截图已复制到剪贴板', 'success');
  });
  els.btnSsSave.addEventListener('click', async () => {
    if (!state.latestScreenshotDataUrl) return;
    const res = await api.saveDataUrlPng({ dataUrl: state.latestScreenshotDataUrl });
    if (!res.canceled) {
      showToast('截图已保存', 'success');
      els.screenshotPreview.classList.add('hidden');
    }
  });

  // 沉浸式图片查看器事件
  els.btnIvCloseTop.addEventListener('click', closeImageViewer);
  bindBackdropClose(els.imageViewerStage, closeImageViewer);
  els.imageViewerStage.addEventListener(
    'wheel',
    (e) => {
      if (!state.imageViewer.open) return;
      e.preventDefault();
      const delta = e.deltaY < 0 ? 0.15 : -0.15;
      state.imageViewer.scale = Math.min(5, Math.max(0.2, +(state.imageViewer.scale + delta).toFixed(2)));
      updateImageViewerTransform();
    },
    { passive: false }
  );
  els.imageViewerStage.addEventListener('mousedown', (e) => {
    if (e.target !== els.imageViewerImg) return;
    state.imageViewer.dragging = true;
    state.imageViewer.startX = e.clientX - state.imageViewer.tx;
    state.imageViewer.startY = e.clientY - state.imageViewer.ty;
    els.imageViewerStage.classList.add('dragging');
  });
  window.addEventListener('mousemove', (e) => {
    if (!state.imageViewer.dragging) return;
    state.imageViewer.tx = e.clientX - state.imageViewer.startX;
    state.imageViewer.ty = e.clientY - state.imageViewer.startY;
    updateImageViewerTransform();
  });
  window.addEventListener('mouseup', () => {
    if (!state.imageViewer.dragging) return;
    state.imageViewer.dragging = false;
    els.imageViewerStage.classList.remove('dragging');
  });
  els.btnIvZoomIn.addEventListener('click', () => {
    state.imageViewer.scale = Math.min(5, +(state.imageViewer.scale + 0.25).toFixed(2));
    updateImageViewerTransform();
  });
  els.btnIvZoomOut.addEventListener('click', () => {
    state.imageViewer.scale = Math.max(0.2, +(state.imageViewer.scale - 0.25).toFixed(2));
    updateImageViewerTransform();
  });
  els.btnIvRotLeft.addEventListener('click', () => {
    state.imageViewer.rotate -= 90;
    updateImageViewerTransform();
  });
  els.btnIvRotRight.addEventListener('click', () => {
    state.imageViewer.rotate += 90;
    updateImageViewerTransform();
  });
  els.btnIvFlipH.addEventListener('click', () => {
    state.imageViewer.flipX *= -1;
    updateImageViewerTransform();
  });
  els.btnIvReset.addEventListener('click', () => {
    state.imageViewer.scale = 1;
    state.imageViewer.rotate = 0;
    state.imageViewer.flipX = 1;
    state.imageViewer.tx = 0;
    state.imageViewer.ty = 0;
    updateImageViewerTransform();
  });
  els.btnIvCopy.addEventListener('click', async () => {
    try {
      await api.copyImageFromUrl(state.imageViewer.src);
      showToast('图片已复制到剪贴板', 'success');
    } catch (err) {
      showToast(`复制失败：${err.message}`, 'error');
    }
  });
  els.btnIvSave.addEventListener('click', async () => {
    try {
      const res = await api.saveImageFromUrl(state.imageViewer.src);
      if (!res.canceled) showToast('图片已保存', 'success');
    } catch (err) {
      showToast(`保存失败：${err.message}`, 'error');
    }
  });

  // 密码库抽屉切换（带查看密码安全锁与超时校验）
  els.btnToggleVault.addEventListener('click', requestOpenVaultDrawer);
  els.btnLockVault.addEventListener('click', () => lockVaultNow(false));
  if (els.btnVaultHealth) els.btnVaultHealth.addEventListener('click', openHealthModal);
  if (els.btnCloseHealthModal) els.btnCloseHealthModal.addEventListener('click', closeHealthModal);
  els.btnOpenStrongGen.addEventListener('click', openStrongPwModal);

  // 所有模态框支持点击半透明遮罩外部关闭，操作更顺手
  const backdropClosePairs = [
    [els.accountModal, closeAccountModal],
    [els.bookmarkModal, closeBookmarkModal],
    [els.folderModal, closeFolderModal],
    [els.settingsModal, closeSettingsModal],
    [els.vaultLockModal, closeVaultLockModal],
    [els.strongPwModal, closeStrongPwModal],
    [els.passphraseModal, closePassphraseModal],
    [els.healthModal, closeHealthModal],
    [els.gaImportModal, closeGaImportModal],
    [els.webpanelModal, closeWebPanelModal],
    [els.opsItemModal, closeOpsItemModal],
    [els.opsBulkModal, closeOpsBulkModal],
    [els.opsSnippetModal, closeOpsSnippetModal]
  ];
  for (const [modalEl, closer] of backdropClosePairs) {
    bindBackdropClose(modalEl, closer);
  }

  // 安全锁表单事件
  els.btnCloseVaultLock.addEventListener('click', closeVaultLockModal);
  els.btnCancelVaultLock.addEventListener('click', closeVaultLockModal);
  els.vaultLockForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const pw = els.vaultLockInput.value;
    els.vaultLockError.classList.add('hidden');

    if (state.vaultLockMode === 'setup' || state.vaultLockMode === 'change') {
      if (pw.length < 4) {
        els.vaultLockError.textContent = '查看密码长度至少需要 4 位';
        els.vaultLockError.classList.remove('hidden');
        return;
      }
      if (pw !== els.vaultLockConfirm.value) {
        els.vaultLockError.textContent = '两次输入的密码不一致';
        els.vaultLockError.classList.remove('hidden');
        return;
      }
      const timeoutMin = Number(els.vaultLockTimeout.value);
      try {
        await api.setVaultPassword(pw, timeoutMin);
        state.settings = await api.getSettings();
        grantVaultUnlock(timeoutMin);
        const cb = state.pendingAfterUnlock;
        closeVaultLockModal();
        showToast(state.vaultLockMode === 'setup' ? '查看密码已设置并解锁密码库' : '查看密码已更新', 'success');
        if (cb) cb();
      } catch (err) {
        els.vaultLockError.textContent = err.message || '设置失败';
        els.vaultLockError.classList.remove('hidden');
      }
    } else {
      const verifyRes = await api.verifyVaultPassword(pw);
      const ok = typeof verifyRes === 'boolean' ? verifyRes : Boolean(verifyRes && verifyRes.ok);
      if (!ok) {
        els.vaultLockError.textContent =
          (verifyRes && verifyRes.message) || '查看密码不正确，请重新输入';
        els.vaultLockError.classList.remove('hidden');
        els.vaultLockInput.select();
        return;
      }
      grantVaultUnlock();
      const cb = state.pendingAfterUnlock;
      closeVaultLockModal();
      showToast('密码库已解锁', 'success');
      if (cb) cb();
    }
  });

  // 强密码生成器事件
  els.btnCloseStrongPw.addEventListener('click', closeStrongPwModal);
  els.btnCancelStrongPw.addEventListener('click', closeStrongPwModal);
  els.btnGenPwRefresh.addEventListener('click', generateCustomStrongPassword);
  els.genLenRange.addEventListener('input', generateCustomStrongPassword);
  [els.genOptUpper, els.genOptLower, els.genOptNum, els.genOptSym].forEach((chk) =>
    chk.addEventListener('change', generateCustomStrongPassword)
  );
  els.btnGenPwCopy.addEventListener('click', async () => {
    await api.copySecret(els.genPwOutput.value, 30);
    showToast('已复制强密码（30 秒后自动清空剪贴板）', 'success');
  });
  els.strongPwForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const password = els.genPwOutput.value;
    const username = els.genSiteUser.value.trim();
    const saved = await api.saveAccount({
      title: els.genSiteTitle.value.trim(),
      url: els.genSiteUrl.value.trim(),
      username,
      password,
      category: '默认'
    });
    await api.copySecret(password, 30);
    closeStrongPwModal();
    await refreshVaultData();

    const tab = getActiveTab();
    if (tab?.webview && tab.url) {
      tab.webview.send('vault:fill', {
        username,
        password,
        autoSubmit: false,
        fillAllPasswords: true
      });
    }
    showToast(`已生成并保存「${saved.title}」的强密码（已复制，30 秒后清空剪贴板）`, 'success');
  });

  // 定时检查免验证时长是否过期（每 15 秒）
  setInterval(() => {
    if (els.vaultDrawer.classList.contains('open')) {
      if (!isVaultUnlocked()) {
        lockVaultNow(false);
      } else {
        updateVaultUnlockStatusText();
      }
    }
  }, 15000);

  els.btnAddAccount.addEventListener('click', () => openAccountModal(null));

  els.vaultSearchInput.addEventListener('input', async (e) => {
    state.searchQuery = e.target.value;
    await refreshVaultData();
  });

  // 右上角毛玻璃「保存 / 更新密码」弹窗事件
  const bannerEyeOpenSvg =
    '<svg viewBox="0 0 16 16" fill="none" style="width:15px;height:15px;"><path d="M1.8 8C3.2 5.2 5.4 3.8 8 3.8C10.6 3.8 12.8 5.2 14.2 8C12.8 10.8 10.6 12.2 8 12.2C5.4 12.2 3.2 10.8 1.8 8Z" stroke="currentColor" stroke-width="1.35"/><circle cx="8" cy="8" r="2" stroke="currentColor" stroke-width="1.35"/></svg>';
  const bannerEyeOffSvg =
    '<svg viewBox="0 0 16 16" fill="none" style="width:15px;height:15px;"><path d="M2.2 2.2L13.8 13.8M6.5 6.6A2 2 0 0 0 9.4 9.5M4.2 4.6C2.9 5.5 2.1 6.7 1.8 8C3.2 10.8 5.4 12.2 8 12.2C9.2 12.2 10.3 11.9 11.3 11.3M6.8 3.9C7.2 3.8 7.6 3.8 8 3.8C10.6 3.8 12.8 5.2 14.2 8C13.8 8.8 13.3 9.5 12.7 10.1" stroke="currentColor" stroke-width="1.35" stroke-linecap="round"/></svg>';
  let bannerPwHideTimer = null;
  els.btnBannerPwEye.addEventListener('click', () => {
    const isPw = els.saveBannerPw.type === 'password';
    els.saveBannerPw.type = isPw ? 'text' : 'password';
    els.btnBannerPwEye.innerHTML = isPw ? bannerEyeOffSvg : bannerEyeOpenSvg;
    els.btnBannerPwEye.title = isPw ? '隐藏密码' : '查看明文密码';
    if (bannerPwHideTimer) clearTimeout(bannerPwHideTimer);
    if (isPw) {
      bannerPwHideTimer = setTimeout(() => {
        els.saveBannerPw.type = 'password';
        els.btnBannerPwEye.innerHTML = bannerEyeOpenSvg;
        els.btnBannerPwEye.title = '查看明文密码';
        bannerPwHideTimer = null;
      }, 10000);
    }
  });
  els.btnBannerSave.addEventListener('click', async () => {
    const cap = state.pendingCapture;
    if (!cap) return;
    const title = els.saveBannerNote.value.trim() || cap.title || cap.domain;
    const username = els.saveBannerUser.value.trim();
    const editedPassword = els.saveBannerPw.value;
    if (!editedPassword) {
      showToast('密码不能为空', 'error');
      return;
    }
    const selectedScope = els.saveBannerScope ? els.saveBannerScope.value : '';
    if (cap.mode === 'update' && cap.existing) {
      await api.saveAccount({
        ...cap.existing,
        title,
        username: username || cap.existing.username,
        password: editedPassword,
        matchScope: selectedScope,
        _fromCapture: true
      });
      showToast(`已更新「${title}」的密码`, 'success');
    } else {
      await api.saveAccount({
        title,
        url: cap.url,
        username,
        password: editedPassword,
        matchScope: selectedScope,
        category: '默认',
        _fromCapture: true
      });
      showToast(`已保存「${title}」到本地加密密码库`, 'success');
    }
    state.pendingCapture = null;
    els.saveBannerPw.value = '';
    els.saveBanner.classList.add('hidden');
    await refreshVaultData();
  });

  els.btnBannerSaveNew.addEventListener('click', async () => {
    const cap = state.pendingCapture;
    if (!cap) return;
    const title = els.saveBannerNote.value.trim() || cap.title || cap.domain;
    const username = els.saveBannerUser.value.trim();
    const editedPassword = els.saveBannerPw.value;
    if (!editedPassword) {
      showToast('密码不能为空', 'error');
      return;
    }
    const selectedScope = els.saveBannerScope ? els.saveBannerScope.value : '';
    await api.saveAccount({
      title,
      url: cap.url,
      username,
      password: editedPassword,
      matchScope: selectedScope,
      category: '默认'
    });
    state.pendingCapture = null;
    els.saveBannerPw.value = '';
    els.saveBanner.classList.add('hidden');
    await refreshVaultData();
    showToast(`已另存为新账号「${title}」`, 'success');
  });

  const dismissSaveBanner = () => {
    if (state.pendingCapture?.promptKey) quietSavePrompts.set(state.pendingCapture.promptKey,Date.now()+1800000);
    state.pendingCapture = null;
    els.saveBannerPw.value = '';
    els.saveBanner.classList.add('hidden');
  };
  els.btnBannerDismiss.addEventListener('click', dismissSaveBanner);
  els.btnBannerCancel.addEventListener('click', dismissSaveBanner);

  // 账号编辑模态框（明文密码 10 秒后自动重新脱敏隐藏）
  let accPwAutoHideTimer = null;
  const scheduleAccPwAutoHide = () => {
    if (accPwAutoHideTimer) clearTimeout(accPwAutoHideTimer);
    if (els.accPassword.type === 'text') {
      accPwAutoHideTimer = setTimeout(() => {
        els.accPassword.type = 'password';
        if (els.btnTogglePwVis) els.btnTogglePwVis.textContent = '显示';
        accPwAutoHideTimer = null;
      }, 10000);
    }
  };
  els.btnCloseAccountModal.addEventListener('click', () => {
    if (accPwAutoHideTimer) clearTimeout(accPwAutoHideTimer);
    closeAccountModal();
  });
  els.btnCancelAccount.addEventListener('click', () => {
    if (accPwAutoHideTimer) clearTimeout(accPwAutoHideTimer);
    closeAccountModal();
  });
  els.btnTogglePwVis.addEventListener('click', () => {
    const isPw = els.accPassword.type === 'password';
    els.accPassword.type = isPw ? 'text' : 'password';
    els.btnTogglePwVis.textContent = isPw ? '隐藏' : '显示';
    scheduleAccPwAutoHide();
  });
  els.btnGenPw.addEventListener('click', () => {
    els.accPassword.value = generateStrongPassword(16);
    els.accPassword.type = 'text';
    if (els.btnTogglePwVis) els.btnTogglePwVis.textContent = '隐藏';
    scheduleAccPwAutoHide();
    showToast('已生成 16 位强密码（10 秒后自动隐藏）', 'success');
  });
  els.accountForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const pw = els.accPassword.value;
    const totp = els.accTotp ? els.accTotp.value.trim() : '';
    if (!pw && !totp) {
      showToast('密码和 2FA 密钥至少需要填写一项', 'error');
      return;
    }
    const payload = {
      id: els.accId.value || undefined,
      title: els.accTitle.value,
      url: els.accUrl.value,
      username: els.accUsername.value,
      category: els.accCategory.value,
      password: pw,
      totpSecret: totp,
      totpPeriod: Number($('acc-totp-period')?.value || 30),
      totpAlgorithm: $('acc-totp-algo')?.value || 'SHA1',
      totpDigits: Number($('acc-totp-digits')?.value || 6),
      notes: els.accNotes.value
    };
    const res = await api.saveAccount(payload);
    if (res && res.needUnlock) {
      openVaultLockModal('auto', async () => {
        await api.saveAccount(payload);
        closeAccountModal();
        await refreshVaultData();
        showToast('账号已加密保存', 'success');
      });
      return;
    }
    closeAccountModal();
    await refreshVaultData();
    showToast('账号已加密保存', 'success');
  });

  // 自定义确认框与加密备份口令框事件
  els.btnCloseConfirmModal.addEventListener('click', () => closeConfirmModal(false));
  els.btnConfirmCancel.addEventListener('click', () => closeConfirmModal(false));
  els.btnConfirmOk.addEventListener('click', () => closeConfirmModal(true));
  bindBackdropClose(els.confirmModal, () => closeConfirmModal(false));

  els.btnClosePassphraseModal.addEventListener('click', closePassphraseModal);
  els.btnCancelPassphrase.addEventListener('click', closePassphraseModal);
  els.passphraseForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const pw = els.passphraseInput.value;
    els.passphraseError.classList.add('hidden');
    if (pw.length < 4) {
      els.passphraseError.textContent = '口令长度至少需要 4 位';
      els.passphraseError.classList.remove('hidden');
      return;
    }
    if (passphraseRequireConfirm && pw !== els.passphraseConfirm.value) {
      els.passphraseError.textContent = '两次输入的口令不一致';
      els.passphraseError.classList.remove('hidden');
      return;
    }
    const cb = passphraseCallback;
    closePassphraseModal();
    if (cb) await cb(pw);
  });

  // 账号编辑页单图识别 2FA 二维码
  if (els.btnAccScanTotp) {
    els.btnAccScanTotp.addEventListener('click', async () => {
      try {
        const res = await api.scanTotpImageFile();
        if (!res || res.canceled) return;
        if (res.entries && res.entries.length > 0) {
          const first = res.entries[0];
          els.accTotp.value = first.secret;
          if ($('acc-totp-period') && first.period) $('acc-totp-period').value = String(first.period);
          if ($('acc-totp-algo') && first.algorithm) $('acc-totp-algo').value = first.algorithm;
          if ($('acc-totp-digits') && first.digits) $('acc-totp-digits').value = String(first.digits);
          showToast(`已从二维码识别 2FA 密钥（当前验证码 ${first.previewCode}）`, 'success');
        }
      } catch (err) {
        showToast(`识别失败：${err.message}`, 'error');
      }
    });
  }

  // Google Authenticator 离线批量导入事件
  if (els.btnDrawerImport2fa) els.btnDrawerImport2fa.addEventListener('click', openGaImportModal);
  if (els.btnOpenGaImport) els.btnOpenGaImport.addEventListener('click', openGaImportModal);
  if (els.btnCloseGaModal) els.btnCloseGaModal.addEventListener('click', closeGaImportModal);
  if (els.btnGaCancel) els.btnGaCancel.addEventListener('click', closeGaImportModal);

  if (els.btnGaUpload) {
    els.btnGaUpload.addEventListener('click', async () => {
      els.gaError.classList.add('hidden');
      try {
        const res = await api.scanTotpImageFile();
        if (!res || res.canceled) return;
        renderGaPreview(res.entries || []);
      } catch (err) {
        showGaError(err.message);
      }
    });
  }

  if (els.btnGaClipboard) {
    els.btnGaClipboard.addEventListener('click', async () => {
      els.gaError.classList.add('hidden');
      try {
        const res = await api.scanTotpClipboardImage();
        renderGaPreview(res.entries || []);
      } catch (err) {
        showGaError(err.message);
      }
    });
  }

  if (els.btnGaParseUri) {
    els.btnGaParseUri.addEventListener('click', async () => {
      els.gaError.classList.add('hidden');
      try {
        const res = await api.parseTotpUri(els.gaUriInput.value);
        renderGaPreview(res.entries || []);
      } catch (err) {
        showGaError(err.message);
      }
    });
  }

  if (els.btnGaConfirm) {
    els.btnGaConfirm.addEventListener('click', async () => {
      const selected = gaParsedEntries.filter((e) => e.selected);
      if (selected.length === 0) {
        showToast('请至少勾选一个 2FA 账号');
        return;
      }
      const payload = selected.map((e) => ({
        issuer: e.issuer,
        username: e.username,
        secret: e.secret,
        autoMatch: e.bindAccountId === '__auto__',
        bindAccountId: e.bindAccountId !== '__auto__' && e.bindAccountId !== '__new__' ? e.bindAccountId : ''
      }));
      const doImport = async () => {
        const res = await api.importTotpEntries(payload);
        if (res && res.needUnlock) {
          openVaultLockModal('auto', doImport);
          return;
        }
        closeGaImportModal();
        await refreshVaultData();
        showToast(
          `2FA 导入完成：绑定已有账号 ${res.bound} 个，新建 ${res.created} 个${res.skipped ? `，跳过重复 ${res.skipped} 个` : ''}`,
          'success'
        );
      };
      await doImport();
    });
  }

  // 设置与导入导出模态框
  // 顶部主题图标（弹出四套主题色卡菜单）
  els.btnThemeToggle.addEventListener('click', (e) => {
    e.stopPropagation();
    toggleThemePalette(els.btnThemeToggle);
  });
  if (els.btnRailTheme) {
    els.btnRailTheme.addEventListener('click', (e) => {
      e.stopPropagation();
      toggleThemePalette(els.btnRailTheme);
    });
  }
  if (els.btnHomeTheme) {
    els.btnHomeTheme.addEventListener('click', (e) => {
      e.stopPropagation();
      toggleThemePalette(els.btnHomeTheme);
    });
  }
  if (els.btnRailSettings) {
    els.btnRailSettings.addEventListener('click', openSettingsModal);
  }
  if (els.btnHomeSettings) {
    els.btnHomeSettings.addEventListener('click', openSettingsModal);
  }
  if (els.themePalettePopover) {
    els.themePalettePopover.querySelectorAll('[data-theme-pick]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const picked = btn.dataset.themePick;
        const mode = applyTheme(picked);
        state.settings = await api.updateSettings({ theme: mode });
        hideThemePalette();
        showToast(`已切换至「${ORBIT_THEMES[mode].name}」主题`, 'success');
      });
    });
  }
  document.addEventListener('click', (e) => {
    if (
      els.themePalettePopover &&
      !els.themePalettePopover.classList.contains('hidden') &&
      !els.themePalettePopover.contains(e.target) &&
      !els.btnThemeToggle.contains(e.target) &&
      (!els.btnRailTheme || !els.btnRailTheme.contains(e.target)) &&
      (!els.btnHomeTheme || !els.btnHomeTheme.contains(e.target))
    ) {
      hideThemePalette();
    }
  });

  // 左侧窄导航栏切换交互
  document.querySelectorAll('.orbit-rail-item[data-rail-act]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const act = btn.dataset.railAct;
      if (act === 'home' && els.orbitDocsPanel) {
        els.orbitDocsPanel.scrollIntoView({ behavior: 'smooth', block: 'start' });
      } else if (act === 'bookmarks') {
        els.btnToggleBookmarks.click();
      } else if (act === 'history') {
        els.btnHistory.click();
      } else if (act === 'vault') {
        requestOpenVaultDrawer();
      } else if (act === 'scripts') {
        openOrbitQuickDrawer('scripts');
      } else if (act === 'toolbox') {
        openToolboxModal('calc');
      } else if (act === 'phonebook') {
        openPhonebookModal();
      } else if (act === 'kb') {
        openKbModal();
      } else if (act === 'servers' && typeof window.openServersModal === 'function') {
        window.openServersModal();
      } else if (act === 'easel' && typeof window.openEaselModal === 'function') {
        window.openEaselModal();
      }
    });
  });

  initOrbitToolbox();
  if (typeof window.initOpsExtraModules === 'function') {
    window.initOpsExtraModules();
  }
  window.showToast = showToast;
  window.showConfirm = showConfirm;
  window.__orbitSyncOpsBoard = (board) => {
    if (board) state.opsBoard = board;
  };
  initPhonebookModal();
  initKbModal();

  document.querySelectorAll('.ops-view-btn[data-ops-view]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const mode = btn.dataset.opsView === 'list' ? 'list' : 'card';
      state.opsViewMode = mode;
      try {
        localStorage.setItem('orbit-ops-view-mode', mode);
      } catch {}
      renderOpsGroupsAndCards();
    });
  });

  // 维修资金系统版本记录（折叠/展开 + 表单登记）
  const relPanel = $('orbit-releases-panel');
  const relToggle = $('ops-releases-toggle');
  const relBody = $('ops-releases-body');
  const relForm = $('ops-release-form');
  const relTimeInput = $('ops-rel-time');
  const latestVerBadge = $('ops-latest-version-badge');
  if (relTimeInput && !relTimeInput.value) {
    relTimeInput.value = formatNowForDatetimeLocal();
  }
  if (relToggle && relPanel && relBody) {
    const toggleRel = () => {
      const collapsed = relPanel.classList.toggle('is-collapsed');
      relBody.classList.toggle('hidden', collapsed);
      if (!collapsed && relTimeInput && !relTimeInput.value) {
        relTimeInput.value = formatNowForDatetimeLocal();
      }
    };
    relToggle.addEventListener('click', (e) => {
      if (latestVerBadge && latestVerBadge.contains(e.target)) return;
      toggleRel();
    });
    relToggle.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        toggleRel();
      }
    });
  }
  if (latestVerBadge) {
    latestVerBadge.addEventListener('click', async (e) => {
      e.stopPropagation();
      const ver = latestVerBadge.dataset.ver;
      if (!ver) return;
      await api.copyText(ver);
      showToast(`已复制最新版本号：${ver}`, 'success');
    });
  }
  if (relForm) {
    relForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const verEl = $('ops-rel-version');
      const envEl = $('ops-rel-env');
      const noteEl = $('ops-rel-note');
      const version = verEl ? verEl.value.trim() : '';
      if (!version) return;
      const rawTime = relTimeInput && relTimeInput.value ? relTimeInput.value.replace('T', ' ') : '';
      await api.addOpsRelease({
        version,
        env: envEl ? envEl.value : '生产环境',
        updatedAt: rawTime,
        note: noteEl ? noteEl.value.trim() : ''
      });
      if (verEl) verEl.value = '';
      if (noteEl) noteEl.value = '';
      if (relTimeInput) relTimeInput.value = formatNowForDatetimeLocal();
      await refreshOpsBoard();
      showToast(`已记录版本：${version}`, 'success');
    });
  }

  const btnAddSnippetCat = $('btn-ops-add-snippet-cat');
  if (btnAddSnippetCat) {
    btnAddSnippetCat.addEventListener('click', () => openSnippetCatModal('create'));
  }

  // 运维卡片批量分组 & 单卡快捷移至分组弹窗事件
  const btnBatchMove = $('btn-ops-batch-move');
  if (btnBatchMove) {
    btnBatchMove.addEventListener('click', () => {
      state.opsBatchMode = !state.opsBatchMode;
      state.opsSelectedIds.clear();
      hideOpsMovePopover();
      renderOpsGroupsAndCards();
    });
  }
  const btnBatchExit = $('btn-ops-batch-exit');
  if (btnBatchExit) {
    btnBatchExit.addEventListener('click', () => {
      state.opsBatchMode = false;
      state.opsSelectedIds.clear();
      renderOpsGroupsAndCards();
    });
  }
  const btnBatchAll = $('btn-ops-batch-all');
  if (btnBatchAll) {
    btnBatchAll.addEventListener('click', () => {
      const items = (state.opsBoard.items || []).filter(
        (i) => state.opsActiveGroup === '全部' || i.group === state.opsActiveGroup
      );
      const allSelected = items.length > 0 && items.every((i) => state.opsSelectedIds.has(i.id));
      if (allSelected) {
        items.forEach((i) => state.opsSelectedIds.delete(i.id));
      } else {
        items.forEach((i) => state.opsSelectedIds.add(i.id));
      }
      renderOpsGroupsAndCards();
    });
  }
  const btnBatchConfirm = $('btn-ops-batch-confirm');
  if (btnBatchConfirm) {
    btnBatchConfirm.addEventListener('click', async () => {
      const sel = $('ops-batch-target-group');
      const targetGroup = sel ? sel.value : '';
      if (!targetGroup) return;
      const ids = Array.from(state.opsSelectedIds);
      if (ids.length === 0) {
        showToast('请先点击选择要移动的卡片', 'info');
        return;
      }
      const allItems = state.opsBoard.items || [];
      let moved = 0;
      for (const id of ids) {
        const it = allItems.find((x) => x.id === id);
        if (it && it.group !== targetGroup) {
          await api.saveOpsItem({ id: it.id, title: it.title, url: it.url, group: targetGroup, note: it.note || '' });
          moved++;
        }
      }
      state.opsBatchMode = false;
      state.opsSelectedIds.clear();
      await refreshOpsBoard();
      showToast(moved > 0 ? `已将 ${moved} 张卡片移至分组「${targetGroup}」` : '所选卡片已在目标分组中', 'success');
    });
  }
  document.addEventListener('click', (e) => {
    const pop = $('ops-move-popover');
    if (pop && !pop.classList.contains('hidden') && !pop.contains(e.target)) {
      hideOpsMovePopover();
    }
  });

  // 数据概览卡片快捷跳转
  if (els.opsKpiDocsBtn && els.orbitDocsPanel) {
    els.opsKpiDocsBtn.addEventListener('click', () => els.orbitDocsPanel.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  }
  if (els.opsKpiTodosBtn && els.orbitTodosPanel) {
    els.opsKpiTodosBtn.addEventListener('click', () => {
      els.orbitTodosPanel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      if (els.opsTodoInput) els.opsTodoInput.focus();
    });
  }
  if (els.opsKpiSnippetsBtn && els.orbitScriptsPanel) {
    els.opsKpiSnippetsBtn.addEventListener('click', () => {
      els.orbitScriptsPanel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      if (els.opsSnippetSearch) els.opsSnippetSearch.focus();
    });
  }

  // 首页内嵌大号命令中心键盘交互
  if (els.newtabSearchInput) {
    els.newtabSearchInput.addEventListener('focus', () => renderOrbitCmdDropdown(els.newtabSearchInput.value));
    els.newtabSearchInput.addEventListener('blur', () => setTimeout(hideOrbitCmdDropdown, 160));
    els.newtabSearchInput.addEventListener('input', (e) => renderOrbitCmdDropdown(e.target.value));
    els.newtabSearchInput.addEventListener('keydown', (e) => {
      if (!els.orbitCmdDropdown || els.orbitCmdDropdown.classList.contains('hidden') || cmdDropdownItems.length === 0) {
        return;
      }
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        cmdDropdownIdx = (cmdDropdownIdx + 1) % cmdDropdownItems.length;
        els.orbitCmdDropdown.querySelectorAll('.orbit-cmd-item').forEach((n, i) => n.classList.toggle('selected', i === cmdDropdownIdx));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        cmdDropdownIdx = (cmdDropdownIdx - 1 + cmdDropdownItems.length) % cmdDropdownItems.length;
        els.orbitCmdDropdown.querySelectorAll('.orbit-cmd-item').forEach((n, i) => n.classList.toggle('selected', i === cmdDropdownIdx));
      } else if (e.key === 'Escape') {
        hideOrbitCmdDropdown();
        els.newtabSearchInput.blur();
      } else if (e.key === 'Enter' && cmdDropdownItems[cmdDropdownIdx]) {
        e.preventDefault();
        const picked = cmdDropdownItems[cmdDropdownIdx];
        hideOrbitCmdDropdown();
        els.newtabSearchInput.value = '';
        state.opsSearchQuery = '';
        renderOpsGroupsAndCards();
        renderOpsSnippets();
        picked.run();
      }
    });
  }
  els.btnSettings.addEventListener('click', openSettingsModal);
  els.btnDrawerImport.addEventListener('click', openSettingsModal);
  els.btnCloseSettings.addEventListener('click', closeSettingsModal);

  els.settingSearchEngine.addEventListener('change', async () => {
    state.settings = await api.updateSettings({ searchEngine: els.settingSearchEngine.value });
    showToast('已更新默认搜索引擎', 'success');
  });
  els.settingTheme.addEventListener('change', async () => {
    const mode = applyTheme(els.settingTheme.value);
    state.settings = await api.updateSettings({ theme: mode });
    showToast(`已切换至「${ORBIT_THEMES[mode].name}」主题`, 'success');
  });

  // 设置中心可视化主题色卡点选
  document.querySelectorAll('#settings-theme-swatches [data-setting-theme-pick]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const mode = applyTheme(btn.dataset.settingThemePick);
      state.settings = await api.updateSettings({ theme: mode });
      showToast(`已切换至「${ORBIT_THEMES[mode].name}」主题`, 'success');
    });
  });

  if (els.settingDefaultZoom) {
    els.settingDefaultZoom.addEventListener('change', async () => {
      const z = Number(els.settingDefaultZoom.value) || 1;
      state.settings = await api.updateSettings({ defaultZoom: z });
      showToast(`新开网页默认缩放已设为 ${Math.round(z * 100)}%`, 'success');
    });
  }
  if (els.settingNewtabMode) {
    els.settingNewtabMode.addEventListener('change', async () => {
      const mode = els.settingNewtabMode.value;
      state.settings = await api.updateSettings({ newTabMode: mode });
      if (els.settingNewtabCustomWrap) {
        els.settingNewtabCustomWrap.classList.toggle('hidden', mode !== 'custom');
      }
      showToast('已更新新标签页默认页面', 'success');
    });
  }
  if (els.settingNewtabCustomUrl) {
    els.settingNewtabCustomUrl.addEventListener('change', async () => {
      const url = els.settingNewtabCustomUrl.value.trim();
      state.settings = await api.updateSettings({ newTabCustomUrl: url });
      showToast('已保存自定义新标签页网址', 'success');
    });
  }
  if (els.settingOpsViewMode) {
    els.settingOpsViewMode.addEventListener('change', () => {
      const mode = els.settingOpsViewMode.value === 'list' ? 'list' : 'card';
      state.opsViewMode = mode;
      try {
        localStorage.setItem('orbit-ops-view-mode', mode);
      } catch {}
      renderOpsGroupsAndCards();
      showToast(mode === 'list' ? '看板已切换为极简清单视图' : '看板已切换为紧凑卡片视图', 'success');
    });
  }
  if (els.settingOpsPageSize) {
    els.settingOpsPageSize.addEventListener('change', () => {
      const sz = Number(els.settingOpsPageSize.value);
      state.opsPageSize = Number.isFinite(sz) ? sz : 15;
      state.opsPage = 1;
      try {
        localStorage.setItem('orbit-ops-page-size', String(state.opsPageSize));
      } catch {}
      renderOpsGroupsAndCards();
      showToast('已更新看板每页显示数量', 'success');
    });
  }
  if (els.settingPunchLead) {
    els.settingPunchLead.addEventListener('change', async () => {
      const mins = Number(els.settingPunchLead.value) || 30;
      state.settings = await api.updateSettings({ punchReminderLeadMin: mins });
      showToast(`已设为下班前 ${mins} 分钟提醒打卡与写日志`, 'success');
    });
  }
  if (els.settingClipboardClear) {
    els.settingClipboardClear.addEventListener('change', async () => {
      const sec = Number(els.settingClipboardClear.value);
      state.settings = await api.updateSettings({ clipboardClearSec: Number.isFinite(sec) ? sec : 30 });
      showToast(sec === 0 ? '已关闭复制密码后自动清空剪贴板' : `复制密码后将在 ${sec} 秒后自动清空剪贴板`, 'success');
    });
  }
  const btnOpenDataDir = $('btn-open-data-dir');
  if (btnOpenDataDir) {
    btnOpenDataDir.addEventListener('click', () => api.openDataDir());
  }
  const btnExportWs = $('btn-export-workspace');
  if (btnExportWs) {
    btnExportWs.addEventListener('click', async () => {
      try {
        const res = await api.exportOpsBoard();
        if (!res.canceled) showToast(`工作空间已备份至：${res.filePath}`, 'success');
      } catch (err) {
        showToast(`导出失败：${err.message || err}`, 'error');
      }
    });
  }
  const btnImportWs = $('btn-import-workspace');
  if (btnImportWs) {
    btnImportWs.addEventListener('click', async () => {
      try {
        const res = await api.importOpsBoard();
        if (!res.canceled) {
          await refreshOpsBoard();
          const notes = await api.getNotes();
          if (els.notesTextarea) els.notesTextarea.value = notes;
          if (els.opsMemoTextarea) els.opsMemoTextarea.value = notes;
          const st = res.stats || {};
          showToast(`导入成功：${st.items || 0} 文档、${st.snippets || 0} 脚本、${st.contacts || 0} 电话、${st.kbEntries || 0} 手册`, 'success');
        }
      } catch (err) {
        showToast(`导入失败：${err.message || err}`, 'error');
      }
    });
  }

  // 设置中心左侧分类切换
  document.querySelectorAll('.settings-nav-item[data-settings-tab]').forEach((btn) => {
    btn.addEventListener('click', () => switchSettingsTab(btn.dataset.settingsTab));
  });

  // 点击顶部下班倒计时胶囊直接打开「工作空间与倒计时」设置
  if (els.titlebarClock) {
    els.titlebarClock.addEventListener('click', () => openSettingsModal('workspace'));
  }

  if (els.settingBookmarksDock) {
    els.settingBookmarksDock.addEventListener('change', async () => {
      state.settings = await api.updateSettings({ bookmarksSidebarOpen: els.settingBookmarksDock.checked });
      syncBookmarksDockForView();
      showToast(els.settingBookmarksDock.checked ? '浏览网页时默认展开左侧书签条' : '浏览网页时默认收起左侧书签条', 'success');
    });
  }
  if (els.settingOffworkEnabled) {
    els.settingOffworkEnabled.addEventListener('change', async () => {
      state.settings = await api.updateSettings({ offWorkEnabled: els.settingOffworkEnabled.checked });
      updateOffWorkCountdownUI();
      showToast(els.settingOffworkEnabled.checked ? '已开启顶部栏下班倒计时' : '已隐藏顶部栏下班倒计时', 'success');
    });
  }
  if (els.settingOffworkHour && els.settingOffworkHour.options.length === 0) {
    for (let h = 0; h < 24; h++) {
      const val = String(h).padStart(2, '0');
      const opt = document.createElement('option');
      opt.value = val;
      opt.textContent = `${val} 时`;
      els.settingOffworkHour.appendChild(opt);
    }
  }
  if (els.settingOffworkMin && els.settingOffworkMin.options.length === 0) {
    for (let m = 0; m < 60; m++) {
      const val = String(m).padStart(2, '0');
      const opt = document.createElement('option');
      opt.value = val;
      opt.textContent = `${val} 分`;
      els.settingOffworkMin.appendChild(opt);
    }
  }
  const saveOffWorkTime = async (timeVal) => {
    if (!/^\d{2}:\d{2}$/.test(timeVal)) return;
    state.settings = await api.updateSettings({ offWorkTime: timeVal });
    syncOffWorkSelects(timeVal);
    updateOffWorkCountdownUI();
    showToast(`下班时间已设为 ${timeVal}`, 'success');
  };
  const onOffWorkSelectChange = () => {
    if (!els.settingOffworkHour || !els.settingOffworkMin) return;
    saveOffWorkTime(`${els.settingOffworkHour.value}:${els.settingOffworkMin.value}`);
  };
  if (els.settingOffworkHour) els.settingOffworkHour.addEventListener('change', onOffWorkSelectChange);
  if (els.settingOffworkMin) els.settingOffworkMin.addEventListener('change', onOffWorkSelectChange);
  document.querySelectorAll('[data-offwork-preset]').forEach((btn) => {
    btn.addEventListener('click', () => saveOffWorkTime(btn.dataset.offworkPreset));
  });
  if (els.settingOffworkWeekends) {
    els.settingOffworkWeekends.addEventListener('change', async () => {
      state.settings = await api.updateSettings({ offWorkWeekends: els.settingOffworkWeekends.checked });
      updateOffWorkCountdownUI();
      showToast(els.settingOffworkWeekends.checked ? '周末将显示「周末愉快」' : '周末也将按设定时间倒计时', 'success');
    });
  }
  if (els.settingWorkspaceNickname) {
    let nickTimer = null;
    els.settingWorkspaceNickname.addEventListener('input', () => {
      clearTimeout(nickTimer);
      nickTimer = setTimeout(async () => {
        const nick = els.settingWorkspaceNickname.value.trim() || '运维工作台';
        state.settings = await api.updateSettings({ workspaceNickname: nick });
        updateOffWorkCountdownUI();
      }, 300);
    });
  }
  if (els.settingPunchReminder) {
    els.settingPunchReminder.addEventListener('change', async () => {
      state.settings = await api.updateSettings({ punchReminderEnabled: els.settingPunchReminder.checked });
      showToast(els.settingPunchReminder.checked ? '已开启下班前 30 分钟打卡与日志提醒' : '已关闭下班前打卡提醒', 'success');
    });
  }
  if (els.settingPunchUrl) {
    els.settingPunchUrl.addEventListener('change', async () => {
      const val = els.settingPunchUrl.value.trim() || 'http://192.0.0.48:8018/Frame.aspx';
      els.settingPunchUrl.value = val;
      state.settings = await api.updateSettings({ punchReminderUrl: val });
      showToast('已更新事项跟踪系统网址', 'success');
    });
  }
  const btnTestPunch = $('btn-test-punch-modal');
  if (btnTestPunch) {
    btnTestPunch.addEventListener('click', () => {
      closeSettingsModal();
      showPunchReminderModal({ preview: true });
    });
  }
  initPunchReminderModal();
  if (els.settingAdblockEnabled) {
    els.settingAdblockEnabled.addEventListener('change', async () => {
      state.adBlockConfig = await api.setAdBlockEnabled(els.settingAdblockEnabled.checked);
      updateAdBlockUI();
      showToast(state.adBlockConfig.enabled ? '已开启全局广告与追踪参数拦截' : '已暂停全局广告拦截', 'success');
    });
  }
  if (els.settingHibernateMin) {
    els.settingHibernateMin.addEventListener('change', async () => {
      const mins = Number(els.settingHibernateMin.value) || 0;
      state.settings = await api.updateSettings({ hibernateIdleMin: mins, hibernateUserCustomized: true });
      showToast(mins === 0 ? '已关闭后台标签自动休眠（网页将保持常驻）' : `后台标签闲置 ${mins} 分钟后将自动休眠省内存`, 'success');
    });
  }
  if (els.settingLazyRestoreTabs) {
    els.settingLazyRestoreTabs.addEventListener('change', async () => {
      const lazy = els.settingLazyRestoreTabs.checked;
      state.settings = await api.updateSettings({ lazyRestoreTabs: lazy });
      showToast(lazy ? '已开启：恢复历史标签页时后台标签保持休眠' : '已关闭：恢复历史标签页时直接加载全部网页', 'success');
    });
  }
  els.settingAutoSave.addEventListener('change', async () => {
    state.settings = await api.updateSettings({ autoSavePrompt: els.settingAutoSave.checked });
    showToast('已更新自动保存设置', 'success');
  });
  if (els.settingRestoreSession) {
    els.settingRestoreSession.addEventListener('change', async () => {
      state.settings = await api.updateSettings({ restoreSession: els.settingRestoreSession.checked });
      showToast(els.settingRestoreSession.checked ? '已开启启动时恢复上次标签页' : '已关闭启动时恢复上次标签页', 'success');
    });
  }
  if (els.settingMouseGestures) {
    els.settingMouseGestures.addEventListener('change', async () => {
      const enabled = els.settingMouseGestures.checked;
      state.settings = await api.updateSettings({ mouseGesturesEnabled: enabled });
      for (const tab of state.tabs) {
        if (tab.webview) {
          try { tab.webview.send('vault:set-gestures', enabled); } catch {}
        }
      }
      showToast(enabled ? '已开启网页鼠标手势' : '已关闭网页鼠标手势', 'success');
    });
  }
  const bindShortcutRecorder = (inputEl, fieldKey, defaultVal) => {
    if (!inputEl) return;
    inputEl.addEventListener('keydown', async (e) => {
      e.preventDefault();
      e.stopPropagation();
      const rawKey = String(e.key || '');
      if (['Control', 'Shift', 'Alt', 'Meta'].includes(rawKey)) return;
      let combo = '';
      if (rawKey !== 'Backspace' && rawKey !== 'Delete') {
        const parts = [];
        if (e.ctrlKey || e.metaKey) parts.push('Ctrl');
        if (e.altKey) parts.push('Alt');
        if (e.shiftKey) parts.push('Shift');
        const keyLabel = rawKey.length === 1 ? rawKey.toUpperCase() : rawKey;
        if (parts.length === 0 && !/^F\d{1,2}$/i.test(keyLabel)) {
          showToast('请配合 Ctrl / Alt / Shift 组合键，或使用 F1~F12 功能键', 'info');
          return;
        }
        parts.push(keyLabel);
        combo = parts.join('+');
      }
      inputEl.value = combo;
      if (api.syncScreenshotShortcuts) {
        const res = await api.syncScreenshotShortcuts({ [fieldKey]: combo });
        if (res && res.settings) state.settings = res.settings;
        if (res && res.report) renderScreenshotShortcutReport(res.report);
        const slot = fieldKey === 'screenshotLongShortcut' ? res?.report?.long : res?.report?.region;
        if (slot && slot.conflict) {
          showToast(`快捷键 ${combo} 冲突：${slot.reason}`, 'error');
        } else {
          updateScreenshotMenuLabels();
          showToast(combo ? `快捷键已保存并生效：${combo}` : '已清空该快捷键', 'success');
        }
      }
    });
  };
  bindShortcutRecorder(els.settingScreenshotShortcut, 'screenshotShortcut', 'Ctrl+Shift+X');
  bindShortcutRecorder(els.settingScreenshotLongShortcut, 'screenshotLongShortcut', 'Ctrl+Shift+Q');

  const applyShortcutPreset = async (fieldKey, inputEl, val) => {
    if (inputEl) inputEl.value = val;
    if (api.syncScreenshotShortcuts) {
      const res = await api.syncScreenshotShortcuts({ [fieldKey]: val });
      if (res && res.settings) state.settings = res.settings;
      if (res && res.report) renderScreenshotShortcutReport(res.report);
      updateScreenshotMenuLabels();
      const slot = fieldKey === 'screenshotLongShortcut' ? res?.report?.long : res?.report?.region;
      if (slot && slot.conflict) showToast(`快捷键 ${val} 冲突：${slot.reason}`, 'error');
      else showToast(val ? `快捷键已设为：${val}` : '已清空该快捷键', 'success');
    }
  };
  els.btnSsShortcutReset?.addEventListener('click', () => applyShortcutPreset('screenshotShortcut', els.settingScreenshotShortcut, 'Ctrl+Shift+X'));
  els.btnSsShortcutClear?.addEventListener('click', () => applyShortcutPreset('screenshotShortcut', els.settingScreenshotShortcut, ''));
  els.btnSsLongReset?.addEventListener('click', () => applyShortcutPreset('screenshotLongShortcut', els.settingScreenshotLongShortcut, 'Ctrl+Shift+Q'));
  els.btnSsLongClear?.addEventListener('click', () => applyShortcutPreset('screenshotLongShortcut', els.settingScreenshotLongShortcut, ''));
  els.settingScreenshotAction?.addEventListener('change', async () => {
    const val = els.settingScreenshotAction.value || 'desktop';
    state.settings = await api.updateSettings({ screenshotDefaultAction: val });
    showToast('已更新截图快捷键触发模式', 'success');
  });
  els.settingLockTimeout.addEventListener('change', async () => {
    const mins = Number(els.settingLockTimeout.value);
    state.settings = await api.updateSettings({ vaultLockTimeoutMin: mins });
    if (isVaultUnlocked()) grantVaultUnlock(mins);
    showToast(mins === 0 ? '免验证时长已设为：本次运行有效' : `免验证时长已设为：${mins} 分钟`, 'success');
  });
  els.btnChangeVaultPw.addEventListener('click', async () => {
    closeSettingsModal();
    const hasPw = await api.hasVaultPassword();
    if (!hasPw) {
      openVaultLockModal('setup');
    } else if (isVaultUnlocked()) {
      openVaultLockModal('change');
    } else {
      openVaultLockModal('unlock', () => openVaultLockModal('change'));
    }
  });

  els.btnClearPrivacy.addEventListener('click', async () => {
    const clearCache = els.chkClearCache.checked;
    const clearHistory = els.chkClearHistory.checked;
    const clearCookies = els.chkClearCookies.checked;
    if (!clearCache && !clearHistory && !clearCookies) {
      showToast('请至少勾选一项要清理的数据');
      return;
    }
    if (clearCookies) {
      const ok = await showConfirm(
        '勾选了「Cookie 与网站登录态」，清理后已登录的网页需要重新登录，确定继续吗？',
        '清理网站登录态确认'
      );
      if (!ok) return;
    }
    const { cleared } = await api.clearPrivacyData({ clearCache, clearHistory, clearCookies });
    const cacheBytes = await api.getCacheSize();
    els.infoCacheSize.textContent = `当前缓存：${formatBytes(cacheBytes)}`;
    if (clearHistory) {
      await renderHistoryList('');
    }
    showToast(`已清理：${cleared.join('、')}`, 'success');
  });

  if (els.btnExportEncrypted) {
    els.btnExportEncrypted.addEventListener('click', async () => {
      const doExportEncrypted = () => {
        closeSettingsModal();
        openPassphraseModal({
          title: '导出加密备份 (.vbak)',
          desc: '备份文件将使用 AES-256-GCM 加密，适合跨设备安全迁移，请牢记该口令。',
          requireConfirm: true,
          submitText: '加密并导出',
          onSubmit: async (passphrase) => {
            try {
              const res = await api.exportEncryptedBackup(passphrase);
              if (res && res.needUnlock) {
                openVaultLockModal('unlock', doExportEncrypted);
                return;
              }
              if (res && !res.canceled) {
                showToast('加密备份 (.vbak) 已导出成功', 'success');
              }
            } catch (err) {
              showToast(`导出失败：${err.message}`, 'error');
            }
          }
        });
      };
      const hasPw = await api.hasVaultPassword();
      if (hasPw && !isVaultUnlocked()) {
        closeSettingsModal();
        openVaultLockModal('unlock', doExportEncrypted);
      } else {
        doExportEncrypted();
      }
    });
  }

  els.btnExportJson.addEventListener('click', async () => {
    const doExport = async () => {
      const ok = await showConfirm(
        '导出的 JSON 备份为明文格式，请妥善保管并避免留在公共位置。推荐优先使用「导出加密备份 (.vbak)」。确定继续导出明文 JSON 吗？',
        '导出明文备份确认'
      );
      if (!ok) return;
      try {
        const res = await api.exportJson();
        if (res && res.needUnlock) {
          closeSettingsModal();
          openVaultLockModal('unlock', doExport);
          return;
        }
        if (res && !res.canceled) {
          showToast('明文备份已导出成功，请妥善保管', 'success');
        }
      } catch (err) {
        showToast(`导出失败：${err.message}`, 'error');
      }
    };
    const hasPw = await api.hasVaultPassword();
    if (hasPw && !isVaultUnlocked()) {
      closeSettingsModal();
      openVaultLockModal('unlock', doExport);
    } else {
      await doExport();
    }
  });

  els.btnImportFile.addEventListener('click', async () => {
    try {
      const res = await api.importFile();
      if (!res || res.canceled) return;
      if (res.needPassphrase && res.filePath) {
        closeSettingsModal();
        openPassphraseModal({
          title: '解密加密备份 (.vbak)',
          desc: '请输入导出该 .vbak 备份文件时设置的口令。',
          requireConfirm: false,
          submitText: '解密并导入',
          onSubmit: async (passphrase) => {
            try {
              const decRes = await api.importEncryptedBackupByPath(res.filePath, passphrase);
              await refreshVaultData();
              showToast(`加密备份导入成功：新增 ${decRes.added} 条，更新 ${decRes.updated} 条`, 'success');
            } catch (err) {
              showToast(`解密导入失败：${err.message}`, 'error');
            }
          }
        });
        return;
      }
      await refreshVaultData();
      showToast(`导入成功：新增 ${res.added} 条，更新 ${res.updated} 条`, 'success');
    } catch (err) {
      showToast(`导入失败：${err.message}`, 'error');
    }
  });

  // 全局快捷键（精确判断修饰键，并补齐 Alt+← / Alt+→；设备未授权锁定时屏蔽全局快捷键）
  window.addEventListener('keydown', (e) => {
    const teamLockEl = $('team-auth-lock-overlay');
    if (teamLockEl && !teamLockEl.classList.contains('hidden')) {
      return;
    }
    const key = (e.key || '').toLowerCase();
    const ctrl = e.ctrlKey || e.metaKey;
    const shift = e.shiftKey;
    const alt = e.altKey;

    if (alt && !ctrl && !shift && key === 'arrowleft') {
      e.preventDefault();
      const tab = getActiveTab();
      if (tab?.webview?.canGoBack()) tab.webview.goBack();
    } else if (alt && !ctrl && !shift && key === 'arrowright') {
      e.preventDefault();
      const tab = getActiveTab();
      if (tab?.webview?.canGoForward()) tab.webview.goForward();
    } else if (ctrl && shift && !alt && key === 'tab') {
      e.preventDefault();
      switchTabByOffset(-1);
    } else if (ctrl && !shift && !alt && key === 'tab') {
      e.preventDefault();
      switchTabByOffset(1);
    } else if (ctrl && !shift && !alt && key >= '1' && key <= '9') {
      e.preventDefault();
      switchTabByIndex(Number(key));
    } else if (ctrl && shift && !alt && key === 'c') {
      e.preventDefault();
      copyCurrentPageLink(true);
    } else if (ctrl && shift && !alt && key === 'z') {
      e.preventDefault();
      toggleZenMode();
    } else if (ctrl && shift && !alt && key === 'e') {
      e.preventDefault();
      toggleZapperMode();
    } else if (ctrl && shift && !alt && key === 'a') {
      e.preventDefault();
      toggleWebPanelDrawer();
    } else if (ctrl && alt && !shift && key === 'r') {
      e.preventDefault();
      if (state.readerOpen) closeReaderMode();
      else openReaderMode();
    } else if (ctrl && shift && !alt && key === 't') {
      e.preventDefault();
      reopenClosedTab();
    } else if (ctrl && !shift && !alt && key === 't') {
      e.preventDefault();
      openNewTabBySetting();
    } else if (ctrl && shift && !alt && key === 'n') {
      e.preventDefault();
      api.openIncognitoWindow();
    } else if (ctrl && !shift && !alt && key === 'p') {
      e.preventDefault();
      printActiveTab();
    } else if (ctrl && !shift && !alt && key === 'k') {
      e.preventDefault();
      openSpotlight();
    } else if (ctrl && !shift && !alt && key === 'h') {
      e.preventDefault();
      els.btnHistory.click();
    } else if (ctrl && !shift && !alt && key === '\\') {
      e.preventDefault();
      toggleSplitView();
    } else if (ctrl && !shift && !alt && key === 'w') {
      e.preventDefault();
      if (state.activeTabId) closeTab(state.activeTabId);
    } else if (ctrl && !shift && !alt && key === 'l') {
      e.preventDefault();
      els.addressInput.focus();
      els.addressInput.select();
    } else if ((ctrl && !shift && !alt && key === 'r') || (!ctrl && !shift && !alt && e.key === 'F5')) {
      e.preventDefault();
      reloadActiveTab();
    } else if (ctrl && !shift && !alt && key === 'b') {
      e.preventDefault();
      els.btnToggleBookmarks.click();
    } else if (ctrl && !shift && !alt && key === 'f') {
      e.preventDefault();
      openFindBar();
    } else if (
      document.activeElement !== els.settingScreenshotShortcut &&
      document.activeElement !== els.settingScreenshotLongShortcut &&
      matchesShortcutCombo(e, state.settings?.screenshotShortcut ?? 'Ctrl+Shift+X')
    ) {
      e.preventDefault();
      triggerScreenshotByDefaultMode();
    } else if (
      document.activeElement !== els.settingScreenshotShortcut &&
      document.activeElement !== els.settingScreenshotLongShortcut &&
      matchesShortcutCombo(e, state.settings?.screenshotLongShortcut ?? 'Ctrl+Shift+Q')
    ) {
      e.preventDefault();
      captureFullPageScreenshot();
    } else if (ctrl && !shift && !alt && (key === '=' || key === '+')) {
      e.preventDefault();
      adjustTabZoom(0.1);
    } else if (ctrl && !shift && !alt && key === '-') {
      e.preventDefault();
      adjustTabZoom(-0.1);
    } else if (ctrl && !shift && !alt && key === '0') {
      e.preventDefault();
      resetTabZoom();
    } else if (ctrl && shift && !alt && key === 'p') {
      e.preventDefault();
      els.btnToggleVault.click();
    } else if (e.key === 'Escape') {
      if (state.imageViewer.open) {
        closeImageViewer();
        return;
      }
      if (state.peekWebview) {
        closePeekModal();
        return;
      }
      if (state.readerOpen) {
        closeReaderMode();
        return;
      }
      closeConfirmModal(false);
      closePassphraseModal();
      closeToolboxModal();
      closePhonebookModal();
      closeKbModal();
      closeFindBar();
      closeSpotlight();
      closeAllPopovers();
      closeAccountModal();
      closeBookmarkModal();
      closeFolderModal();
      closeVaultLockModal();
      closeStrongPwModal();
      closeHealthModal();
      closeGaImportModal();
      closeWebPanelModal();
      closeOpsItemModal();
      closeOpsBulkModal();
      closeOpsSnippetModal();
      closeSettingsModal();
    }
  });
}

function syncOffWorkSelects(timeStr = '18:00') {
  const m = String(timeStr || '18:00').match(/^(\d{2}):(\d{2})$/);
  const hh = m ? m[1] : '18';
  const mm = m ? m[2] : '00';
  if (els.settingOffworkHour) els.settingOffworkHour.value = hh;
  if (els.settingOffworkMin) els.settingOffworkMin.value = mm;
}

function computeOffWorkDisplay(info, settings) {
  const s = settings || {};
  if (s.offWorkEnabled === false) {
    return { enabled: false, text: '', done: false, tip: '下班倒计时已关闭 · 点击前往设置开启' };
  }
  const timeStr = String(s.offWorkTime || '18:00');
  const m = timeStr.match(/^(\d{2}):(\d{2})$/);
  const targetH = m ? Number(m[1]) : 18;
  const targetM = m ? Number(m[2]) : 0;

  // 基于北京时间（UTC+8）计算星期与时分秒
  const bjNow = new Date(Date.now() + 8 * 3600 * 1000);
  const day = bjNow.getUTCDay(); // 0=日, 6=六
  if (s.offWorkWeekends !== false && (day === 0 || day === 6)) {
    return {
      enabled: true,
      text: '周末愉快',
      done: true,
      tip: `今天是${day === 0 ? '周日' : '周六'}，好好休息！点击可设置下班时间`
    };
  }

  const curSec = bjNow.getUTCHours() * 3600 + bjNow.getUTCMinutes() * 60 + bjNow.getUTCSeconds();
  const targetSec = targetH * 3600 + targetM * 60;
  const diff = targetSec - curSec;
  if (diff <= 0) {
    return {
      enabled: true,
      text: '已下班',
      done: true,
      tip: `今日下班时间 ${timeStr} 已到，辛苦了！点击可修改下班时间`
    };
  }
  const hh = String(Math.floor(diff / 3600)).padStart(2, '0');
  const mm = String(Math.floor((diff % 3600) / 60)).padStart(2, '0');
  const ss = String(diff % 60).padStart(2, '0');
  return {
    enabled: true,
    text: `下班 ${hh}:${mm}:${ss}`,
    done: false,
    tip: `距离今日下班（${timeStr}）还有 ${hh} 小时 ${mm} 分 ${ss} 秒 · 点击可修改`
  };
}

function updateOffWorkCountdownUI() {
  if (!window.VaultCalendar) return;
  const info = window.VaultCalendar.getBeijingCalendarInfo(new Date());
  const off = computeOffWorkDisplay(info, state.settings);
  const sep = els.titlebarClock ? els.titlebarClock.querySelector('.tb-clock-sep') : null;
  if (els.tbClockTime) {
    els.tbClockTime.textContent = off.text;
    els.tbClockTime.classList.toggle('hidden', !off.enabled);
    els.tbClockTime.classList.toggle('is-done', Boolean(off.done));
  }
  if (sep) sep.classList.toggle('hidden', !off.enabled);
  if (els.tbClockFest) els.tbClockFest.textContent = info.festivalShort || info.dateShort;
  if (els.titlebarClock) {
    els.titlebarClock.title = `${off.tip}\n${info.dateFull} · ${info.termText}\n${info.festivalText}`;
  }
  if (els.ntClockTime) els.ntClockTime.textContent = info.time24;
  if (els.opsLiveTs) els.opsLiveTs.textContent = String(Math.floor(Date.now() / 1000));
  if (els.opsGreeting) {
    const hour = Number(info.time24.slice(0, 2));
    const teamName = String(state.teamMemberName || '').trim();
    const customNick = String((state.settings && state.settings.workspaceNickname) || '').trim();
    const nick = teamName || customNick || '运维工作台';
    const prefix = hour < 6 ? '夜深了' : hour < 12 ? '早上好' : hour < 14 ? '中午好' : hour < 18 ? '下午好' : '晚上好';
    els.opsGreeting.textContent = `${prefix}，${nick}`;
  }
  if (els.ntClockDate) els.ntClockDate.textContent = info.dateFull;
  if (els.ntSolarTerm) els.ntSolarTerm.textContent = info.termText;
  if (els.ntFestivalCountdown) els.ntFestivalCountdown.textContent = info.festivalText;
}

function showPunchReminderModal({ remainMin = 30, preview = false } = {}) {
  const modal = $('punch-reminder-modal');
  if (!modal) return;
  const url = (state.settings && state.settings.punchReminderUrl) || 'http://192.0.0.48:8018/Frame.aspx';
  const urlEl = $('punch-tracker-url');
  const subEl = $('punch-modal-sub');
  if (urlEl) urlEl.textContent = url;
  if (subEl) {
    const timeStr = (state.settings && state.settings.offWorkTime) || '18:00';
    subEl.textContent = preview
      ? `（预览效果）每天下班（${timeStr}）前 30 分钟将弹出此提醒，需点击「确定」关闭。`
      : remainMin > 0
      ? `距离今日下班（${timeStr}）还有约 ${remainMin} 分钟，请及时完成考勤打卡与工作日志登记。`
      : `已到下班时间（${timeStr}），离开前别忘了考勤打卡与填写工作日志！`;
  }
  modal.classList.remove('hidden');
  const confirmBtn = $('btn-punch-confirm');
  if (confirmBtn) setTimeout(() => confirmBtn.focus(), 40);
}

function checkDailyPunchReminder() {
  const s = state.settings || {};
  if (s.punchReminderEnabled === false) return;
  const modal = $('punch-reminder-modal');
  if (!modal || !modal.classList.contains('hidden')) return;

  const bjNow = new Date(Date.now() + 8 * 3600 * 1000);
  const day = bjNow.getUTCDay();
  if (s.offWorkWeekends !== false && (day === 0 || day === 6)) return;

  const p = (n) => String(n).padStart(2, '0');
  const todayKey = `${bjNow.getUTCFullYear()}-${p(bjNow.getUTCMonth() + 1)}-${p(bjNow.getUTCDate())}`;
  try {
    if (localStorage.getItem('orbit-punch-reminded-date') === todayKey) return;
  } catch {}

  const leadMin = Number(s.punchReminderLeadMin) || 30;
  const timeStr = String(s.offWorkTime || '18:00');
  const m = timeStr.match(/^(\d{2}):(\d{2})$/);
  const targetMin = (m ? Number(m[1]) : 18) * 60 + (m ? Number(m[2]) : 0);
  const curMin = bjNow.getUTCHours() * 60 + bjNow.getUTCMinutes();
  const triggerMin = targetMin - leadMin;

  // 在 [下班前 N 分钟, 下班后 30 分钟] 窗口内触发一次，防止错过整点
  if (curMin >= triggerMin && curMin <= targetMin + 30) {
    try {
      localStorage.setItem('orbit-punch-reminded-date', todayKey);
    } catch {}
    const remain = Math.max(0, targetMin - curMin);
    showPunchReminderModal({ remainMin: remain, preview: false });
    try {
      if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
        new Notification('ORBIT 下班前提醒', {
          body: '距离下班还有半小时，记得打卡和在事项跟踪系统写工作日志！'
        });
      }
    } catch {}
  }
}

function initPunchReminderModal() {
  const modal = $('punch-reminder-modal');
  if (!modal) return;
  const btnConfirm = $('btn-punch-confirm');
  const btnOpenUrl = $('btn-punch-open-url');
  const btnCopyUrl = $('btn-punch-copy-url');
  if (btnConfirm) {
    btnConfirm.addEventListener('click', () => {
      modal.classList.add('hidden');
    });
  }
  if (btnOpenUrl) {
    btnOpenUrl.addEventListener('click', () => {
      const url = (state.settings && state.settings.punchReminderUrl) || 'http://192.0.0.48:8018/Frame.aspx';
      openBookmarkSmart(url);
      showToast('已在新标签页打开事项跟踪系统（点击「确定」关闭提醒弹窗）', 'info');
    });
  }
  if (btnCopyUrl) {
    btnCopyUrl.addEventListener('click', async () => {
      const url = (state.settings && state.settings.punchReminderUrl) || 'http://192.0.0.48:8018/Frame.aspx';
      await api.copyText(url);
      showToast('已复制事项跟踪系统网址', 'success');
    });
  }
}

function startBeijingClock() {
  if (!window.VaultCalendar) return;
  const tick = () => {
    updateOffWorkCountdownUI();
    checkDailyPunchReminder();
    refreshVisibleTotpBadges();
  };
  tick();
  setInterval(tick, 1000);
}

// ==================== macOS Dock 风格物理波浪联动放大 ====================
function attachMacDockMagnifier(containerSelector, itemSelector, { axis = 'x', maxScale = 1.34, radius = 92, liftPx = 3 } = {}) {
  const container = document.querySelector(containerSelector);
  if (!container) return;

  let rafId = null;
  let pointerPos = null;

  const getItems = () => Array.from(container.querySelectorAll(itemSelector));

  const renderFrame = () => {
    rafId = null;
    const items = getItems();
    if (pointerPos === null) {
      for (const el of items) {
        el.style.transform = '';
        el.style.marginLeft = '';
        el.style.marginRight = '';
        el.style.marginTop = '';
        el.style.marginBottom = '';
      }
      return;
    }

    // 阶段 1：先一次性批量读取布局信息，避免读写交错导致的每帧多次强制重排 (Layout Thrashing)
    const measurements = items.map((el) => {
      if (el.disabled) return { el, disabled: true, center: 0 };
      const rect = el.getBoundingClientRect();
      return {
        el,
        disabled: false,
        center: axis === 'x' ? rect.left + rect.width / 2 : rect.top + rect.height / 2
      };
    });

    // 阶段 2：集中写入样式
    for (const m of measurements) {
      const { el } = m;
      if (m.disabled) {
        el.style.transform = '';
        continue;
      }
      const dist = Math.abs(pointerPos - m.center);
      if (dist < radius) {
        const ratio = Math.cos((dist / radius) * (Math.PI / 2));
        const smooth = ratio * ratio;
        const scale = 1 + (maxScale - 1) * smooth;
        const extraSpace = (scale - 1) * (axis === 'x' ? 9 : 7);
        if (axis === 'x') {
          const lift = -liftPx * smooth;
          el.style.transform = `translateY(${lift.toFixed(2)}px) scale(${scale.toFixed(3)})`;
          el.style.marginLeft = `${extraSpace.toFixed(1)}px`;
          el.style.marginRight = `${extraSpace.toFixed(1)}px`;
        } else {
          const shift = liftPx * smooth;
          el.style.transform = `translateX(${shift.toFixed(2)}px) scale(${scale.toFixed(3)})`;
          el.style.marginTop = `${extraSpace.toFixed(1)}px`;
          el.style.marginBottom = `${extraSpace.toFixed(1)}px`;
        }
      } else {
        el.style.transform = '';
        el.style.marginLeft = '';
        el.style.marginRight = '';
        el.style.marginTop = '';
        el.style.marginBottom = '';
      }
    }
  };

  container.addEventListener('mousemove', (e) => {
    // 鼠标在下拉弹窗内部时不触发背后按钮放大
    if (e.target && e.target.closest && e.target.closest('.popover')) {
      if (pointerPos !== null) {
        pointerPos = null;
        if (!rafId) rafId = requestAnimationFrame(renderFrame);
      }
      return;
    }
    pointerPos = axis === 'x' ? e.clientX : e.clientY;
    if (!rafId) rafId = requestAnimationFrame(renderFrame);
  });

  container.addEventListener('mouseleave', () => {
    pointerPos = null;
    if (!rafId) rafId = requestAnimationFrame(renderFrame);
  });
}

// ==================== 初始化 ====================
async function init() {
  bindTabRail();
  if (state.isIncognito) {
    document.body.classList.add('is-incognito');
    if (els.incognitoBadge) els.incognitoBadge.classList.remove('hidden');
    document.title = 'ORBIT（隐私无痕）';
  }
  // 启用 macOS Dock 物理波浪放大（顶部左右工具栏 + 左侧悬浮书签条）
  attachMacDockMagnifier('.nav-actions', '.icon-btn', { axis: 'x', maxScale: 1.32, radius: 88, liftPx: 3 });
  attachMacDockMagnifier('.toolbar-right', '.icon-btn', { axis: 'x', maxScale: 1.32, radius: 96, liftPx: 3 });
  attachMacDockMagnifier('#bookmarks-tree', '.dock-bm-btn, .dock-folder-btn', { axis: 'y', maxScale: 1.24, radius: 90, liftPx: 2 });
  startBeijingClock();
  setInterval(tickEnabledTabAutoRefresh, 1000);
  // 每 60 秒检查后台闲置标签页并自动休眠释放内存
  setInterval(hibernateIdleTabs, 60000);
  // 单轮并行拉取全部初始化数据，避免多次串行 IPC 阻塞首屏
  const [
    webviewPreload,
    settings,
    isMax,
    info,
    lockStatus,
    notes,
    sitePrefs,
    adBlockCfg,
    workspaces,
    webPanels,
    zappedSelectors,
    savedDownloads
  ] = await Promise.all([
    api.getWebviewPreload(),
    api.getSettings(),
    api.isMaximized(),
    api.getVaultInfo(),
    api.getVaultUnlockStatus(),
    api.getNotes(),
    api.getSitePrefs(),
    api.getAdBlockConfig(),
    api.listWorkspaces(),
    api.listWebPanels(),
    api.getZappedSelectors(),
    state.isIncognito ? Promise.resolve([]) : api.listDownloads()
  ]);
  state.webviewPreload = webviewPreload;
  state.settings = settings;
  document.body.classList.toggle('is-maximized', isMax);
  let savedTheme = 'blackgold';
  try {
    savedTheme = window.localStorage.getItem('orbit-theme') || state.settings.theme || 'blackgold';
  } catch {
    savedTheme = state.settings.theme || 'blackgold';
  }
  applyTheme(savedTheme);
  const bmOpen = state.settings.bookmarksSidebarOpen !== false;
  els.bookmarksSidebar.classList.toggle('open', bmOpen);
  els.btnToggleBookmarks.classList.toggle('active', bmOpen);
  // 密码库启动时始终默认收起锁定，点击查看时按安全锁规则验证
  els.vaultDrawer.classList.remove('open');
  els.btnToggleVault.classList.remove('active');
  els.encryptionStatus.textContent = `已加密 · ${info.encryptionMode}`;
  applyVaultLockState(lockStatus);
  els.notesTextarea.value = notes;
  if (els.opsMemoTextarea) {
    els.opsMemoTextarea.value = notes;
    if (els.opsMemoChars) els.opsMemoChars.textContent = `${String(notes || '').length} 字`;
  }
  state.sitePrefs = sitePrefs || {};
  state.adBlockConfig = adBlockCfg || { enabled: true, whitelist: [] };
  state.workspaces = workspaces && workspaces.length ? workspaces : [{ id: 'ws-default', name: '默认', icon: '🌊' }];
  state.activeWorkspaceId = state.workspaces[0].id;
  state.webPanels = webPanels || [];
  state.zappedSelectors = zappedSelectors || {};
  renderWorkspaceUI();
  if (!state.isIncognito && Array.isArray(savedDownloads) && savedDownloads.length > 0) {
    state.downloads = savedDownloads;
    els.downloadsDot.classList.remove('hidden');
    els.downloadsDot.classList.add('done');
  }

  bindEvents();
  bindTeamEvents();
  bindNotificationEvents();
  bindOrbitRightTabs();
  await Promise.all([refreshBookmarks(), refreshVaultData(), refreshOpsBoard()]);
  setTimeout(() => initTeamAuthOnStartup(), 600);

  // 拦截关闭窗口请求：弹出二次确认防止误关正在干活的网页
  let closeConfirmBusy = false;
  if (api.onConfirmCloseRequest) {
    api.onConfirmCloseRequest(async () => {
      if (closeConfirmBusy) return;
      closeConfirmBusy = true;
      try {
        const openPages = buildCurrentSessionTabsList();
        const msg =
          openPages.length > 0
            ? `当前还有 ${openPages.length} 个正在浏览的网页标签，确定要关闭 ORBIT 浏览器吗？`
            : '确定要关闭 ORBIT 浏览器吗？';
        const ok = await showConfirm(msg, '确认退出 ORBIT');
        if (ok) {
          if (!state.isIncognito) {
            await api.saveLastSessionTabs(openPages).catch(() => {});
          }
          await api.confirmCloseWindow();
        }
      } finally {
        closeConfirmBusy = false;
      }
    });
  }

  // 若用户开启“启动时恢复上次标签页”且非隐私窗口，则恢复上次会话（含固定标签与容器状态）
  const restoreSavedSessionTabsNow = async (tabsList = null) => {
    const savedTabs = Array.isArray(tabsList) ? tabsList : await api.getLastSessionTabs().catch(() => []);
    if (!Array.isArray(savedTabs) || savedTabs.length === 0) {
      showToast('没有可恢复的历史网页会话', 'info');
      return false;
    }
    savedTabs.forEach((t, idx) => {
      const wsExists = state.workspaces.some((w) => w.id === t.workspaceId);
      createTab(t.url, {
        background: idx > 0,
        lazyLoad: idx > 0 && Boolean(state.settings && state.settings.lazyRestoreTabs),
        savedTitle: t.title || '',
        pinned: Boolean(t.pinned),
        workspaceId: wsExists ? t.workspaceId : state.activeWorkspaceId,
        containerId: t.containerId || '',
        customLabel: t.customLabel || ''
      });
    });
    showToast(`已恢复上次打开的 ${savedTabs.length} 个网页标签`, 'success');
    return true;
  };
  window.restoreSavedSessionTabsNow = restoreSavedSessionTabsNow;

  let restored = false;
  if (!state.isIncognito) {
    const [uncleanInfo, savedTabs] = await Promise.all([
      api.getUncleanExitInfo ? api.getUncleanExitInfo().catch(() => ({ wasUncleanExit: false })) : { wasUncleanExit: false },
      api.getLastSessionTabs().catch(() => [])
    ]);
    const hasSaved = Array.isArray(savedTabs) && savedTabs.length > 0;
    if (state.settings.restoreSession && hasSaved) {
      await restoreSavedSessionTabsNow(savedTabs);
      restored = true;
    } else if (uncleanInfo && uncleanInfo.wasUncleanExit && hasSaved) {
      // 上次被强制关闭/异常退出时：优先弹出恢复确认，并同步在通知中心留痕以防误点取消
      showWorkspaceHome();
      restored = true;
      addOrbitNotification({
        dedupKey: `unclean-restore-${Date.now()}`,
        category: 'reminder',
        title: `上次意外关闭，保留了 ${savedTabs.length} 个网页`,
        body: '点击下方按钮可一键恢复上次未关闭的全部网页标签。',
        actionLabel: '一键恢复网页',
        actionType: 'restore-last-session'
      });
      setTimeout(async () => {
        const ok = await showConfirm(
          `检测到上次 ORBIT 被意外或强制关闭，系统已自动保留上次打开的 ${savedTabs.length} 个网页标签，是否立即全部恢复？`,
          '恢复意外关闭的网页'
        );
        if (ok) {
          await restoreSavedSessionTabsNow(savedTabs);
        }
      }, 450);
    }
  }
  if (!restored) {
    showWorkspaceHome();
  }
}

// ==================== ORBIT 运维智能百宝箱（笔记式计算器 / JSON / Diff / 编解码与权限） ====================
function openToolboxModal(tabName = 'calc') {
  const modal = $('toolbox-modal');
  if (!modal) return;
  closeAllPopovers();
  modal.classList.remove('hidden');
  switchToolboxTab(tabName);
}

function closeToolboxModal() {
  const modal = $('toolbox-modal');
  if (modal) modal.classList.add('hidden');
}

function switchToolboxTab(tabName) {
  const tabs = document.querySelectorAll('.toolbox-tab[data-tb-tab]');
  tabs.forEach((t) => t.classList.toggle('active', t.dataset.tbTab === tabName));
  ['calc', 'json', 'diff', 'codec'].forEach((name) => {
    const panel = $(`tb-panel-${name}`);
    if (panel) panel.classList.toggle('hidden', name !== tabName);
  });
  if (tabName === 'calc') {
    const input = $('calc-pad-input');
    if (input) setTimeout(() => input.focus(), 30);
  }
}

function initOrbitToolbox() {
  const tb = window.OrbitToolbox;
  const modal = $('toolbox-modal');
  if (!tb || !modal) return;

  const btnOpenHome = $('btn-open-toolbox-home');
  if (btnOpenHome) btnOpenHome.addEventListener('click', () => openToolboxModal('calc'));

  const btnClose = $('btn-close-toolbox');
  if (btnClose) btnClose.addEventListener('click', closeToolboxModal);
  bindBackdropClose(modal, closeToolboxModal);

  document.querySelectorAll('.toolbox-tab[data-tb-tab]').forEach((btn) => {
    btn.addEventListener('click', () => switchToolboxTab(btn.dataset.tbTab));
  });

  // ---- 1. 智能笔记式计算器（带快捷运算符插入） ----
  const calcInput = $('calc-pad-input');
  const calcResults = $('calc-pad-results');
  const calcTotalVal = $('calc-total-val');
  const calcTotalMeta = $('calc-total-meta');
  const btnCopyTotal = $('btn-calc-copy-total');
  let latestCalcTotalRaw = '0';

  const renderCalcPad = () => {
    if (!calcInput || !calcResults) return;
    const text = calcInput.value;
    try {
      localStorage.setItem('orbit-calc-pad', text);
    } catch {}
    const res = tb.evaluateCalcPad(text);
    latestCalcTotalRaw = res.totalRaw;
    if (calcTotalVal) calcTotalVal.textContent = res.totalDisplay || '0';
    if (calcTotalMeta) calcTotalMeta.textContent = `共 ${res.count} 行数值`;

    calcResults.innerHTML = '';
    for (const row of res.rows) {
      const div = document.createElement('div');
      div.className = `calc-res-row ${row.display ? 'has-val' : ''}`;
      div.textContent = row.display ? `= ${row.display}` : '';
      if (row.display) {
        div.title = `点击复制：${row.raw}`;
        div.addEventListener('click', async () => {
          await api.copyText(row.raw);
          showToast(`已复制结果：${row.raw}`, 'success');
        });
      }
      calcResults.appendChild(div);
    }
    calcResults.scrollTop = calcInput.scrollTop;
  };

  const insertAtCalcCursor = (snippet) => {
    if (!calcInput) return;
    const start = calcInput.selectionStart ?? calcInput.value.length;
    const end = calcInput.selectionEnd ?? calcInput.value.length;
    const before = calcInput.value.slice(0, start);
    const after = calcInput.value.slice(end);
    calcInput.value = before + snippet + after;
    const nextPos = start + snippet.length;
    calcInput.focus();
    calcInput.setSelectionRange(nextPos, nextPos);
    renderCalcPad();
  };

  if (calcInput) {
    try {
      const saved = localStorage.getItem('orbit-calc-pad');
      if (saved) calcInput.value = saved;
    } catch {}
    calcInput.addEventListener('input', renderCalcPad);
    calcInput.addEventListener('scroll', () => {
      if (calcResults) calcResults.scrollTop = calcInput.scrollTop;
    });
    renderCalcPad();
  }

  modal.querySelectorAll('[data-calc-ins]').forEach((btn) => {
    btn.addEventListener('click', () => insertAtCalcCursor(btn.dataset.calcIns));
  });
  modal.querySelectorAll('[data-calc-line]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (!calcInput) return;
      const prefix = calcInput.value && !calcInput.value.endsWith('\n') ? '\n' : '';
      insertAtCalcCursor(`${prefix}${btn.dataset.calcLine}\n`);
    });
  });
  const btnNewline = $('btn-calc-newline');
  if (btnNewline) btnNewline.addEventListener('click', () => insertAtCalcCursor('\n'));
  const btnCalcClear = $('btn-calc-clear');
  if (btnCalcClear) {
    btnCalcClear.addEventListener('click', () => {
      if (!calcInput) return;
      calcInput.value = '';
      renderCalcPad();
      calcInput.focus();
    });
  }
  const btnCalcSample = $('btn-calc-sample');
  if (btnCalcSample) {
    btnCalcSample.addEventListener('click', () => {
      if (!calcInput) return;
      calcInput.value = [
        '惠城区余额 = 125,400.50 + 38,200',
        '仲恺区余额 = 89,600 - 4,500',
        '合计 = 惠城区余额 + 仲恺区余额',
        '8600 的 15%',
        '256 GB to MB',
        '100 Mbps to MB/s'
      ].join('\n');
      renderCalcPad();
      calcInput.focus();
    });
  }
  if (btnCopyTotal) {
    btnCopyTotal.addEventListener('click', async () => {
      await api.copyText(latestCalcTotalRaw);
      showToast(`已复制总计：${latestCalcTotalRaw}`, 'success');
    });
  }

  // ---- 2. JSON 格式化 / 压缩 / 校验（支持输入时实时校验并精确定位行列） ----
  const jsonInput = $('json-input');
  const jsonOutput = $('json-output');
  const jsonStatus = $('json-status-bar');
  const runJson = (mode, indent = 2) => {
    if (!jsonInput || !jsonOutput || !jsonStatus) return;
    if (!jsonInput.value.trim()) {
      jsonOutput.value = '';
      jsonStatus.className = 'tb-status-bar';
      jsonStatus.textContent = '等待输入 JSON…';
      return;
    }
    const res = tb.formatJsonTool(jsonInput.value, mode, indent);
    if (res.ok) {
      jsonOutput.value = res.output;
      jsonStatus.className = 'tb-status-bar ok';
      jsonStatus.textContent = `✓ JSON 校验通过（${res.summary || `输出 ${res.output.length} 字符`}）`;
    } else {
      jsonStatus.className = 'tb-status-bar err';
      jsonStatus.textContent = `✕ ${res.error}`;
    }
  };
  let jsonLiveTimer = null;
  if (jsonInput) {
    jsonInput.addEventListener('input', () => {
      clearTimeout(jsonLiveTimer);
      jsonLiveTimer = setTimeout(() => runJson('pretty', 2), 200);
    });
  }
  modal.querySelectorAll('[data-json-act]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const act = btn.dataset.jsonAct;
      if (act === 'pretty2') runJson('pretty', 2);
      else if (act === 'pretty4') runJson('pretty', 4);
      else runJson(act, 2);
    });
  });
  const btnJsonSample = $('btn-json-sample');
  if (btnJsonSample && jsonInput) {
    btnJsonSample.addEventListener('click', () => {
      jsonInput.value = '{"service":"orbit-gateway","port":8443,"nodes":["10.253.234.190","10.253.234.191"],"tls":true}';
      runJson('pretty', 2);
    });
  }
  const btnJsonCopy = $('btn-json-copy');
  if (btnJsonCopy && jsonOutput) {
    btnJsonCopy.addEventListener('click', async () => {
      if (!jsonOutput.value) return;
      await api.copyText(jsonOutput.value);
      showToast('已复制 JSON 结果', 'success');
    });
  }
  const btnJsonClear = $('btn-json-clear');
  if (btnJsonClear && jsonInput && jsonOutput && jsonStatus) {
    btnJsonClear.addEventListener('click', () => {
      jsonInput.value = '';
      jsonOutput.value = '';
      jsonStatus.className = 'tb-status-bar';
      jsonStatus.textContent = '等待输入 JSON…';
    });
  }

  // ---- 3. 文本对比 Diff（支持实时自动对比 + 仅看差异行） ----
  const diffLeft = $('diff-left');
  const diffRight = $('diff-right');
  const diffTrim = $('diff-ignore-trim');
  const diffOnlyChanges = $('diff-only-changes');
  const diffOut = $('diff-output');
  const diffSummary = $('diff-summary');
  const runDiff = () => {
    if (!diffLeft || !diffRight || !diffOut) return;
    if (!diffLeft.value && !diffRight.value) {
      diffOut.innerHTML = '';
      if (diffSummary) diffSummary.textContent = '粘贴左右两段配置或文本即可实时对比';
      return;
    }
    const res = tb.computeLineDiff(diffLeft.value, diffRight.value, { ignoreTrim: Boolean(diffTrim?.checked) });
    if (diffSummary) {
      diffSummary.textContent = `+${res.added} 新增 · -${res.removed} 删除 · ${res.same} 行相同`;
    }
    diffOut.innerHTML = '';
    const onlyDiff = Boolean(diffOnlyChanges?.checked);
    const displayRows = onlyDiff ? res.rows.filter((r) => r.type !== 'same') : res.rows;
    if (displayRows.length === 0) {
      diffOut.innerHTML = '<div class="empty-state" style="padding:18px;">✓ 两段文本内容完全一致，无任何差异</div>';
      return;
    }
    for (const r of displayRows) {
      const lineEl = document.createElement('div');
      lineEl.className = `diff-line ${r.type}`;
      const sign = r.type === 'add' ? '+' : r.type === 'del' ? '-' : ' ';
      lineEl.innerHTML = `<span class="diff-ln">${r.leftNo ?? ''}</span><span class="diff-ln">${r.rightNo ?? ''}</span><span>${sign}</span><span>${escapeHtml(r.text)}</span>`;
      diffOut.appendChild(lineEl);
    }
  };
  let diffTimer = null;
  const scheduleDiff = () => {
    clearTimeout(diffTimer);
    diffTimer = setTimeout(runDiff, 180);
  };
  if (diffLeft) diffLeft.addEventListener('input', scheduleDiff);
  if (diffRight) diffRight.addEventListener('input', scheduleDiff);
  const btnDiffRun = $('btn-diff-run');
  if (btnDiffRun) btnDiffRun.addEventListener('click', runDiff);
  if (diffTrim) diffTrim.addEventListener('change', runDiff);
  if (diffOnlyChanges) diffOnlyChanges.addEventListener('change', runDiff);
  const btnDiffSample = $('btn-diff-sample');
  if (btnDiffSample && diffLeft && diffRight) {
    btnDiffSample.addEventListener('click', () => {
      diffLeft.value = 'server {\n  listen 80;\n  server_name 10.253.234.190;\n  proxy_read_timeout 60s;\n}';
      diffRight.value = 'server {\n  listen 443 ssl;\n  server_name 10.253.234.190;\n  proxy_read_timeout 120s;\n  client_max_body_size 50m;\n}';
      runDiff();
    });
  }
  const btnDiffSwap = $('btn-diff-swap');
  if (btnDiffSwap && diffLeft && diffRight) {
    btnDiffSwap.addEventListener('click', () => {
      const tmp = diffLeft.value;
      diffLeft.value = diffRight.value;
      diffRight.value = tmp;
      runDiff();
    });
  }
  const btnDiffClear = $('btn-diff-clear');
  if (btnDiffClear && diffLeft && diffRight && diffOut) {
    btnDiffClear.addEventListener('click', () => {
      diffLeft.value = '';
      diffRight.value = '';
      diffOut.innerHTML = '';
      if (diffSummary) diffSummary.textContent = '粘贴左右两段配置或文本即可实时对比';
    });
  }

  // ---- 4. 编解码、JWT 离线解析、SHA-256 & Linux chmod ----
  const codecInput = $('codec-input');
  const codecOutput = $('codec-output');
  modal.querySelectorAll('[data-codec-act]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (!codecInput || !codecOutput) return;
      const val = codecInput.value;
      const act = btn.dataset.codecAct;
      try {
        if (act === 'b64-enc') {
          codecOutput.textContent = tb.base64EncodeUtf8(val);
        } else if (act === 'b64-dec') {
          codecOutput.textContent = tb.base64DecodeUtf8(val);
        } else if (act === 'url-enc') {
          codecOutput.textContent = encodeURIComponent(val);
        } else if (act === 'url-dec') {
          codecOutput.textContent = decodeURIComponent(val);
        } else if (act === 'sha256') {
          const data = new TextEncoder().encode(val);
          const hashBuf = await crypto.subtle.digest('SHA-256', data);
          const hex = Array.from(new Uint8Array(hashBuf))
            .map((b) => b.toString(16).padStart(2, '0'))
            .join('');
          codecOutput.textContent = `SHA-256 (Hex):\n${hex}`;
        } else if (act === 'jwt-dec') {
          const j = tb.decodeJwtOffline(val);
          if (!j.ok) {
            codecOutput.textContent = `✕ ${j.error}`;
          } else {
            const fmtTs = (s) => (s ? new Date(s * 1000).toLocaleString('zh-CN', { hour12: false }) : '无');
            const statusLine = j.isExpired === null ? '无过期字段' : j.isExpired ? '⚠ 已过期' : '✓ 有效期内';
            codecOutput.textContent = [
              `状态：${statusLine}  |  签发：${fmtTs(j.iat)}  |  过期：${fmtTs(j.exp)}`,
              '',
              '--- Header ---',
              JSON.stringify(j.header, null, 2),
              '',
              '--- Payload ---',
              JSON.stringify(j.payload, null, 2)
            ].join('\n');
          }
        }
      } catch (err) {
        codecOutput.textContent = `✕ 转换失败：${err.message || '输入格式有误'}`;
      }
    });
  });
  const btnCodecUseOut = $('btn-codec-use-out');
  if (btnCodecUseOut && codecInput && codecOutput) {
    btnCodecUseOut.addEventListener('click', () => {
      const out = (codecOutput.textContent || '').trim();
      if (!out || out === '结果将显示在这里…' || out.startsWith('✕ ')) return;
      codecInput.value = out;
      codecInput.focus();
      showToast('已将结果回填至输入框', 'info');
    });
  }
  const btnCodecCopy = $('btn-codec-copy');
  if (btnCodecCopy && codecOutput) {
    btnCodecCopy.addEventListener('click', async () => {
      await api.copyText(codecOutput.textContent || '');
      showToast('已复制编解码结果', 'success');
    });
  }

  const chmodOctalInput = $('chmod-octal-input');
  const chmodSymVal = $('chmod-sym-val');
  const chmodCmdText = $('chmod-cmd-text');
  const readRoleBits = (role) => {
    const row = modal.querySelector(`.chmod-row[data-role="${role}"]`);
    return {
      r: Boolean(row?.querySelector('[data-bit="r"]')?.checked),
      w: Boolean(row?.querySelector('[data-bit="w"]')?.checked),
      x: Boolean(row?.querySelector('[data-bit="x"]')?.checked)
    };
  };
  const writeRoleBits = (role, bits) => {
    const row = modal.querySelector(`.chmod-row[data-role="${role}"]`);
    if (!row) return;
    ['r', 'w', 'x'].forEach((k) => {
      const box = row.querySelector(`[data-bit="${k}"]`);
      if (box) box.checked = Boolean(bits[k]);
    });
  };
  const syncChmodFromMatrix = () => {
    const res = tb.chmodFromBits(readRoleBits('owner'), readRoleBits('group'), readRoleBits('pub'));
    if (chmodOctalInput) chmodOctalInput.value = res.octal;
    if (chmodSymVal) chmodSymVal.textContent = res.symbolic;
    if (chmodCmdText) chmodCmdText.textContent = res.command;
  };
  const applyChmodOctal = (octalStr) => {
    const parsed = tb.chmodFromOctal(octalStr);
    if (!parsed) return;
    writeRoleBits('owner', parsed.owner);
    writeRoleBits('group', parsed.group);
    writeRoleBits('pub', parsed.pub);
    if (chmodOctalInput) chmodOctalInput.value = parsed.octal;
    if (chmodSymVal) chmodSymVal.textContent = parsed.symbolic;
    if (chmodCmdText) chmodCmdText.textContent = parsed.command;
  };
  modal.querySelectorAll('.chmod-row input[type="checkbox"]').forEach((cb) => {
    cb.addEventListener('change', syncChmodFromMatrix);
  });
  if (chmodOctalInput) {
    chmodOctalInput.addEventListener('input', (e) => applyChmodOctal(e.target.value));
  }
  modal.querySelectorAll('[data-chmod-preset]').forEach((btn) => {
    btn.addEventListener('click', () => applyChmodOctal(btn.dataset.chmodPreset));
  });
  const btnChmodCopy = $('btn-chmod-copy');
  if (btnChmodCopy && chmodCmdText) {
    btnChmodCopy.addEventListener('click', async () => {
      await api.copyText(chmodCmdText.textContent || '');
      showToast(`已复制命令：${chmodCmdText.textContent}`, 'success');
    });
  }
}

// ==================== 单位常用电话本 ====================
let pbActiveGroup = '全部';
let pbSearchQuery = '';

function openPhonebookModal() {
  const modal = $('phonebook-modal');
  if (!modal) return;
  closeAllPopovers();
  renderPhonebookList();
  modal.classList.remove('hidden');
  const search = $('pb-search-input');
  if (search) setTimeout(() => search.focus(), 30);
}

function closePhonebookModal() {
  const modal = $('phonebook-modal');
  if (modal) modal.classList.add('hidden');
}

function renderPhonebookList() {
  const listEl = $('pb-list');
  const tabsEl = $('pb-group-tabs');
  const subEl = $('pb-total-sub');
  if (!listEl || !tabsEl) return;

  const contacts = Array.isArray(state.opsBoard.contacts) ? state.opsBoard.contacts : [];
  if (subEl) subEl.textContent = `共 ${contacts.length} 条`;

  const baseGroups = ['住建/区县', '银行对接', '运维/厂商', '其他单位'];
  const allGroups = [...baseGroups];
  for (const c of contacts) {
    const g = c.group || '其他单位';
    if (!allGroups.includes(g)) allGroups.push(g);
  }
  const datalist = $('pb-group-datalist');
  if (datalist) {
    datalist.innerHTML = allGroups.map((g) => `<option value="${escapeHtml(g)}"></option>`).join('');
  }
  if (pbActiveGroup !== '全部' && !allGroups.includes(pbActiveGroup)) pbActiveGroup = '全部';

  tabsEl.innerHTML = '';
  for (const g of ['全部', ...allGroups]) {
    const cnt = g === '全部' ? contacts.length : contacts.filter((c) => (c.group || '其他单位') === g).length;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `ops-group-tab ${pbActiveGroup === g ? 'active' : ''}`;
    btn.textContent = `${g} ${cnt}`;
    btn.addEventListener('click', () => {
      pbActiveGroup = g;
      renderPhonebookList();
    });
    tabsEl.appendChild(btn);
  }

  const q = pbSearchQuery.trim().toLowerCase();
  const filtered = contacts.filter((c) => {
    if (pbActiveGroup !== '全部' && (c.group || '其他单位') !== pbActiveGroup) return false;
    if (!q) return true;
    return `${c.org} ${c.name || ''} ${c.phone} ${c.group || ''} ${c.note || ''}`.toLowerCase().includes(q);
  });

  if (filtered.length === 0) {
    listEl.innerHTML =
      contacts.length === 0
        ? '<div class="empty-state" style="padding:28px;">电话本暂无记录，点击右上角「+ 新增电话」或「批量粘贴」快速录入各单位电话</div>'
        : '<div class="empty-state" style="padding:24px;">未找到匹配的单位或电话号码</div>';
    return;
  }

  listEl.innerHTML = '';
  for (const c of filtered) {
    const row = document.createElement('div');
    row.className = 'pb-row';
    row.innerHTML = `
      <div class="pb-main">
        <div class="pb-org-line">
          <span class="pb-org">${escapeHtml(c.org)}</span>
          ${c.name ? `<span class="pb-person">${escapeHtml(c.name)}</span>` : ''}
          <span class="pb-group-tag">${escapeHtml(c.group || '其他单位')}</span>
        </div>
        ${c.note ? `<div class="pb-note">${escapeHtml(c.note)}</div>` : ''}
      </div>
      <button type="button" class="pb-phone-btn" data-act="copy" title="点击一键复制电话号码">${escapeHtml(c.phone)}</button>
      <div class="pb-acts">
        <button type="button" class="acc-op-btn" data-act="edit" title="编辑">
          <svg viewBox="0 0 16 16" fill="none"><path d="M11.2 2.8L13.2 4.8L5.6 12.4L3 13L3.6 10.4L11.2 2.8Z" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/></svg>
        </button>
        <button type="button" class="acc-op-btn danger" data-act="del" title="删除">
          <svg viewBox="0 0 16 16" fill="none"><path d="M4 4L12 12M12 4L4 12" stroke="currentColor" stroke-width="1.35" stroke-linecap="round"/></svg>
        </button>
      </div>
    `;
    row.querySelector('[data-act="copy"]').addEventListener('click', async () => {
      await api.copyText(c.phone);
      showToast(`已复制 ${c.org} 电话：${c.phone}`, 'success');
    });
    row.querySelector('[data-act="edit"]').addEventListener('click', () => {
      const form = $('pb-edit-form');
      const bulkBox = $('pb-bulk-box');
      if (bulkBox) bulkBox.classList.add('hidden');
      if (form) form.classList.remove('hidden');
      $('pb-edit-id').value = c.id;
      $('pb-org').value = c.org || '';
      $('pb-name').value = c.name || '';
      $('pb-phone').value = c.phone || '';
      $('pb-group').value = c.group || '住建/区县';
      $('pb-note').value = c.note || '';
      $('pb-org').focus();
    });
    row.querySelector('[data-act="del"]').addEventListener('click', async () => {
      const ok = await showConfirm(`确定删除「${c.org}（${c.phone}）」吗？`, '删除电话记录');
      if (!ok) return;
      await api.deleteOpsContact(c.id);
      await refreshOpsBoard();
      showToast(`已删除 ${c.org}`);
    });
    listEl.appendChild(row);
  }
}

function initPhonebookModal() {
  const modal = $('phonebook-modal');
  if (!modal) return;
  const btnClose = $('btn-close-phonebook');
  if (btnClose) btnClose.addEventListener('click', closePhonebookModal);
  bindBackdropClose(modal, closePhonebookModal);

  const searchInput = $('pb-search-input');
  if (searchInput) {
    searchInput.addEventListener('input', (e) => {
      pbSearchQuery = e.target.value;
      renderPhonebookList();
    });
  }

  const editForm = $('pb-edit-form');
  const bulkBox = $('pb-bulk-box');
  const btnToggleAdd = $('btn-pb-toggle-add');
  const btnToggleBulk = $('btn-pb-toggle-bulk');
  const btnCancelEdit = $('btn-pb-cancel-edit');
  const btnCancelBulk = $('btn-pb-cancel-bulk');
  const btnDoBulk = $('btn-pb-do-bulk');

  if (btnToggleAdd && editForm) {
    btnToggleAdd.addEventListener('click', () => {
      if (bulkBox) bulkBox.classList.add('hidden');
      const willShow = editForm.classList.contains('hidden');
      editForm.classList.toggle('hidden', !willShow);
      if (willShow) {
        $('pb-edit-id').value = '';
        $('pb-org').value = '';
        $('pb-name').value = '';
        $('pb-phone').value = '';
        $('pb-group').value = pbActiveGroup !== '全部' ? pbActiveGroup : '住建/区县';
        $('pb-note').value = '';
        $('pb-org').focus();
      }
    });
  }
  if (btnCancelEdit && editForm) {
    btnCancelEdit.addEventListener('click', () => editForm.classList.add('hidden'));
  }
  if (editForm) {
    editForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const org = $('pb-org').value.trim();
      const phone = $('pb-phone').value.trim();
      if (!org || !phone) return;
      await api.saveOpsContact({
        id: $('pb-edit-id').value || undefined,
        org,
        name: $('pb-name').value.trim(),
        phone,
        group: $('pb-group').value.trim() || '住建/区县',
        note: $('pb-note').value.trim()
      });
      editForm.classList.add('hidden');
      await refreshOpsBoard();
      showToast(`已保存 ${org} 联系电话`, 'success');
    });
  }
  if (btnToggleBulk && bulkBox) {
    btnToggleBulk.addEventListener('click', () => {
      if (editForm) editForm.classList.add('hidden');
      const willShow = bulkBox.classList.contains('hidden');
      bulkBox.classList.toggle('hidden', !willShow);
      if (willShow) {
        $('pb-bulk-group').value = pbActiveGroup !== '全部' ? pbActiveGroup : '住建/区县';
        $('pb-bulk-text').focus();
      }
    });
  }
  if (btnCancelBulk && bulkBox) {
    btnCancelBulk.addEventListener('click', () => bulkBox.classList.add('hidden'));
  }
  if (btnDoBulk && bulkBox) {
    btnDoBulk.addEventListener('click', async () => {
      const raw = $('pb-bulk-text').value;
      const grp = $('pb-bulk-group').value.trim() || '住建/区县';
      const res = await api.bulkImportOpsContacts(raw, grp);
      if (!res || res.added === 0) {
        showToast('未识别到有效电话号码，请检查格式', 'error');
        return;
      }
      $('pb-bulk-text').value = '';
      bulkBox.classList.add('hidden');
      await refreshOpsBoard();
      showToast(`成功批量导入 ${res.added} 条单位电话`, 'success');
    });
  }
}

// ==================== 常见问题解答 (FAQ) & 常用操作手册 ====================
let kbTypeFilter = 'all'; // 'all' | 'faq' | 'manual'
let kbCatFilter = '全部';
let kbSearchQuery = '';
let kbActiveId = null;
let kbIsEditing = false;

function openKbModal(selectId = null) {
  const modal = $('kb-modal');
  if (!modal) return;
  closeAllPopovers();
  kbIsEditing = false;
  if (typeof selectId === 'string' && selectId) {
    kbActiveId = selectId;
    kbTypeFilter = 'all';
    kbCatFilter = '全部';
  }
  renderKbModal();
  modal.classList.remove('hidden');
  const search = $('kb-search-input');
  if (search) setTimeout(() => search.focus(), 30);
}

function closeKbModal() {
  const modal = $('kb-modal');
  if (modal) modal.classList.add('hidden');
}

function formatKbDate(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

function renderKbModal() {
  const listEl = $('kb-list');
  const catsEl = $('kb-cat-tabs');
  const emptyPane = $('kb-empty-pane');
  const readPane = $('kb-read-pane');
  const editForm = $('kb-edit-form');
  if (!listEl || !catsEl) return;

  const entries = Array.isArray(state.opsBoard.kbEntries) ? state.opsBoard.kbEntries : [];

  document.querySelectorAll('#kb-modal [data-kb-type]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.kbType === kbTypeFilter);
  });

  const baseCats = ['维修资金业务', '服务器/中间件', '数据库排查', '网络/堡垒机', '其他'];
  const allCats = [...baseCats];
  for (const e of entries) {
    const c = e.category || '其他';
    if (!allCats.includes(c)) allCats.push(c);
  }
  const datalist = $('kb-cat-datalist');
  if (datalist) {
    datalist.innerHTML = allCats.map((c) => `<option value="${escapeHtml(c)}"></option>`).join('');
  }
  if (kbCatFilter !== '全部' && !allCats.includes(kbCatFilter)) kbCatFilter = '全部';

  catsEl.innerHTML = '';
  for (const c of ['全部', ...allCats]) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `cat-pill ${kbCatFilter === c ? 'active' : ''}`;
    btn.textContent = c;
    btn.addEventListener('click', () => {
      kbCatFilter = c;
      renderKbModal();
    });
    catsEl.appendChild(btn);
  }

  const q = kbSearchQuery.trim().toLowerCase();
  const filtered = entries.filter((e) => {
    if (kbTypeFilter !== 'all' && e.type !== kbTypeFilter) return false;
    if (kbCatFilter !== '全部' && (e.category || '其他') !== kbCatFilter) return false;
    if (!q) return true;
    return `${e.title} ${e.category || ''} ${e.url || ''} ${e.content || ''}`.toLowerCase().includes(q);
  });

  if (!kbActiveId || !filtered.some((e) => e.id === kbActiveId)) {
    kbActiveId = filtered.length > 0 ? filtered[0].id : null;
  }

  listEl.innerHTML = '';
  if (filtered.length === 0) {
    listEl.innerHTML = '<div class="empty-state" style="padding:18px;">暂无匹配条目</div>';
  } else {
    for (const item of filtered) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `kb-list-item ${item.id === kbActiveId && !kbIsEditing ? 'active' : ''}`;
      btn.innerHTML = `
        <div class="kb-item-top">
          <span class="kb-type-pill ${item.type === 'manual' ? 'manual' : ''}">${item.type === 'manual' ? '操作手册' : 'FAQ'}</span>
          <span class="kb-item-cat">${escapeHtml(item.category || '其他')}${item.url ? '<em class="kb-item-link-tag">🔗 文档</em>' : ''}</span>
        </div>
        <div class="kb-item-title">${escapeHtml(item.title)}</div>
      `;
      btn.addEventListener('click', () => {
        kbIsEditing = false;
        kbActiveId = item.id;
        renderKbModal();
      });
      listEl.appendChild(btn);
    }
  }

  // 右侧面板状态
  if (kbIsEditing) {
    if (emptyPane) emptyPane.classList.add('hidden');
    if (readPane) readPane.classList.add('hidden');
    if (editForm) editForm.classList.remove('hidden');
    return;
  }
  if (editForm) editForm.classList.add('hidden');

  const active = entries.find((e) => e.id === kbActiveId);
  if (!active) {
    if (readPane) readPane.classList.add('hidden');
    if (emptyPane) emptyPane.classList.remove('hidden');
    return;
  }
  if (emptyPane) emptyPane.classList.add('hidden');
  if (readPane) readPane.classList.remove('hidden');

  const typeBadge = $('kb-read-type');
  if (typeBadge) {
    typeBadge.textContent = active.type === 'manual' ? '常用操作手册' : '常见问题 FAQ';
    typeBadge.className = `kb-type-pill ${active.type === 'manual' ? 'manual' : ''}`;
  }
  if ($('kb-read-cat')) $('kb-read-cat').textContent = active.category || '其他';
  if ($('kb-read-time')) $('kb-read-time').textContent = active.updatedAt ? `更新于 ${formatKbDate(active.updatedAt)}` : '';
  if ($('kb-read-title')) $('kb-read-title').textContent = active.title;
  const docBar = $('kb-read-docbar');
  const urlEl = $('kb-read-url');
  if (docBar) {
    docBar.classList.toggle('hidden', !active.url);
    if (active.url && urlEl) urlEl.textContent = active.url;
  }
  const contentEl = $('kb-read-content');
  if (contentEl) {
    contentEl.textContent = active.content || (active.url ? '（该条目为在线文档链接，可点击上方「复制链接」发给同事，或点击「打开」直接查看）' : '');
  }
}

function openKbEditor(entry = null) {
  kbIsEditing = true;
  $('kb-edit-id').value = entry ? entry.id : '';
  $('kb-edit-type').value = entry ? entry.type : kbTypeFilter === 'manual' ? 'manual' : 'faq';
  $('kb-edit-cat').value = entry ? entry.category || '维修资金业务' : kbCatFilter !== '全部' ? kbCatFilter : '维修资金业务';
  $('kb-edit-title').value = entry ? entry.title : '';
  if ($('kb-edit-url')) $('kb-edit-url').value = entry ? entry.url || '' : '';
  $('kb-edit-content').value = entry ? entry.content || '' : '';
  renderKbModal();
  setTimeout(() => $('kb-edit-title')?.focus(), 20);
}

function initKbModal() {
  const modal = $('kb-modal');
  if (!modal) return;
  const btnClose = $('btn-close-kb');
  if (btnClose) btnClose.addEventListener('click', closeKbModal);
  bindBackdropClose(modal, closeKbModal);

  modal.querySelectorAll('[data-kb-type]').forEach((btn) => {
    btn.addEventListener('click', () => {
      kbTypeFilter = btn.dataset.kbType || 'all';
      kbIsEditing = false;
      renderKbModal();
    });
  });

  const searchInput = $('kb-search-input');
  if (searchInput) {
    searchInput.addEventListener('input', (e) => {
      kbSearchQuery = e.target.value;
      renderKbModal();
    });
  }

  const btnNew = $('btn-kb-new');
  if (btnNew) btnNew.addEventListener('click', () => openKbEditor(null));

  const btnCopy = $('btn-kb-copy');
  if (btnCopy) {
    btnCopy.addEventListener('click', async () => {
      const active = (state.opsBoard.kbEntries || []).find((e) => e.id === kbActiveId);
      if (!active) return;
      const parts = [`【${active.title}】`];
      if (active.url) parts.push(`在线文档：${active.url}`);
      if (active.content) parts.push(active.content);
      await api.copyText(parts.join('\n'));
      showToast('已复制全文到剪贴板', 'success');
    });
  }

  const btnCopyUrl = $('btn-kb-copy-url');
  if (btnCopyUrl) {
    btnCopyUrl.addEventListener('click', async () => {
      const active = (state.opsBoard.kbEntries || []).find((e) => e.id === kbActiveId);
      if (!active || !active.url) return;
      await api.copyText(active.url);
      showToast('已复制在线文档链接，可直接发送', 'success');
    });
  }

  const btnCopyShare = $('btn-kb-copy-share');
  if (btnCopyShare) {
    btnCopyShare.addEventListener('click', async () => {
      const active = (state.opsBoard.kbEntries || []).find((e) => e.id === kbActiveId);
      if (!active || !active.url) return;
      await api.copyText(`《${active.title}》\n${active.url}`);
      showToast('已复制「标题 + 链接」，可直接发给对方', 'success');
    });
  }

  const btnOpenUrl = $('btn-kb-open-url');
  if (btnOpenUrl) {
    btnOpenUrl.addEventListener('click', () => {
      const active = (state.opsBoard.kbEntries || []).find((e) => e.id === kbActiveId);
      if (!active || !active.url) return;
      closeKbModal();
      openBookmarkSmart(active.url);
    });
  }

  const btnEdit = $('btn-kb-edit');
  if (btnEdit) {
    btnEdit.addEventListener('click', () => {
      const active = (state.opsBoard.kbEntries || []).find((e) => e.id === kbActiveId);
      if (active) openKbEditor(active);
    });
  }

  const btnDel = $('btn-kb-del');
  if (btnDel) {
    btnDel.addEventListener('click', async () => {
      const active = (state.opsBoard.kbEntries || []).find((e) => e.id === kbActiveId);
      if (!active) return;
      const ok = await showConfirm(`确定删除条目「${active.title}」吗？`, '删除手册条目');
      if (!ok) return;
      await api.deleteOpsKb(active.id);
      kbActiveId = null;
      await refreshOpsBoard();
      showToast('已删除条目');
    });
  }

  const btnCancel = $('btn-kb-cancel');
  if (btnCancel) {
    btnCancel.addEventListener('click', () => {
      kbIsEditing = false;
      renderKbModal();
    });
  }

  const editForm = $('kb-edit-form');
  if (editForm) {
    editForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const title = $('kb-edit-title').value.trim();
      const url = $('kb-edit-url') ? $('kb-edit-url').value.trim() : '';
      const content = $('kb-edit-content').value.trim();
      if (!title) return;
      if (!url && !content) {
        showToast('请至少填写「在线文档链接」或「详细内容」中的一项', 'error');
        return;
      }
      const saved = await api.saveOpsKb({
        id: $('kb-edit-id').value || undefined,
        type: $('kb-edit-type').value,
        category: $('kb-edit-cat').value.trim() || '维修资金业务',
        title,
        url,
        content
      });
      kbIsEditing = false;
      if (saved && saved.id) kbActiveId = saved.id;
      await refreshOpsBoard();
      showToast('已保存到手册库', 'success');
    });
  }
}

init();
