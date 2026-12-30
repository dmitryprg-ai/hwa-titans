// ==UserScript==
// @name         Dungeon of the Titans
// @namespace    http://tampermonkey.net/
// @version      2026-12-30_v.3.10
// @description  try to take over the world!
// @author       You
// @match        https://www.hero-wars-alliance.com/*
// @icon         https://www.google.com/s2/favicons?sz=64&domain=hero-wars-alliance.com
// @updateURL    https://raw.githubusercontent.com/dmitryprg-ai/hwa-titans/main/hwa_extension.js
// @downloadURL  https://raw.githubusercontent.com/dmitryprg-ai/hwa-titans/main/hwa_extension.js
// @grant        none
// ==/UserScript==


(async function() {
    'use strict';

    /// ======== OPTIONS ==========
    const WARDEN = false

    function loadBoolSetting(key, defaultValue) {
        const saved = localStorage.getItem(key)
        return saved === null ? defaultValue : saved === 'true'
    }

    let PRESERVE_LOG = loadBoolSetting('PRESERVE_LOG', true)
    let LOG_ACTIONS = loadBoolSetting('LOG_ACTIONS', true)
    // reload the page when the game itself crashes (wasm OOM / uncaught exception), see handleGameError()
    let RELOAD_ON_GAME_CRASH = loadBoolSetting('RELOAD_ON_GAME_CRASH', true)
    const PERSISTED_LOGS_KEY = 'persistedLogs'

    const MACRO_SESSION_START_KEY = 'macroSessionStart'
    const MACRO_RELOAD_COUNT_KEY = 'macroReloadCount'
    const MACRO_RELOAD_REASONS_KEY = 'macroReloadReasons'

    // keep in sync with the @version header above; GM_info is used when the manager exposes it
    const SCRIPT_VERSION = (typeof GM_info !== 'undefined' && GM_info.script && GM_info.script.version) || '2026-12-30_v.3.10'

    // Diagnostic log: only what is worth reporting - errors and reloads - kept across reloads.
    // The on-screen action log holds 20 lines and the macro refills it within seconds of coming
    // back, so anything interesting is pushed out of it long before anyone can read it.
    const DIAG_LOG_KEY = 'diagLog'
    const DIAG_LOG_MAX = 200
    let DIAG_LOG_ENABLED = loadBoolSetting('DIAG_LOG', true)

    function diagLogTime() {
        return new Date().toLocaleString('ru-RU', { hour12: false })
    }

    // toolbar: false for callers that already print their own line there, so it is not doubled
    function diagLog(kind, text, toolbar = true) {
        if (toolbar) addError('[' + kind + '] ' + text)
        if (!DIAG_LOG_ENABLED) return
        try {
            const entries = JSON.parse(localStorage.getItem(DIAG_LOG_KEY)) || []
            const line = String(text).slice(0, 600)
            const last = entries[entries.length - 1]
            // a message repeating back to back collapses into one entry with a counter
            if (last && last.kind === kind && last.text === line) {
                last.count = (last.count || 1) + 1
                last.time = diagLogTime()
            } else {
                entries.push({ time: diagLogTime(), kind, text: line })
            }
            localStorage.setItem(DIAG_LOG_KEY, JSON.stringify(entries.slice(-DIAG_LOG_MAX)))
        } catch {}
    }

    function formatDiagLog() {
        try {
            const entries = JSON.parse(localStorage.getItem(DIAG_LOG_KEY)) || []
            return entries
                .map(e => e.time + '  [' + e.kind + '] ' + e.text + (e.count > 1 ? '  (x' + e.count + ')' : ''))
                .join('\n')
        } catch {
            return ''
        }
    }

    // reload reason categories, in the order they should be displayed
    const RELOAD_REASON_LABELS = {
        oom: 'OOM',
        crash: 'Game crashes',
        wrong_screen: 'Wrong screens',
        other: 'Other'
    }

    let GAME_LOAD_TIMEOUT = Number(localStorage.getItem('GAME_LOAD_TIMEOUT') || 10000) // Time required for the game to initialize

    let DELAY_CHECK_CYCLE = Number(localStorage.getItem('DELAY_CHECK_CYCLE') || 10000) // check control pixel every 100msec until MAX_WAIT_BEFORE_RETRY
    const MAX_WAIT_BEFORE_RETRY = 5000 // max waiting time for a new screen to appear
    const MAX_RETRIES = 3 // after 3 retries if screen didn't appear => page will be reloaded and script restarts
    const RELOAD_PAGE_ON_FAILURE = true //

    //initial dungeon delays
    const MAX_FLOORS = 10000
    let DELAY_AFTER_CLICKING_GUILD = Number(localStorage.getItem('DELAY_AFTER_CLICKING_GUILD') || 5000)
    let DELAY_AFTER_CLICKING_DUNGEON = Number(localStorage.getItem('DELAY_AFTER_CLICKING_DUNGEON') || 5000)
    let EXTRA_GATE_DELAY_FIRST_FLOOR = Number(localStorage.getItem('EXTRA_GATE_DELAY_FIRST_FLOOR') || 500)
    let EXTRA_WALK_DELAY_FIRST_FLOOR = Number(localStorage.getItem('EXTRA_WALK_DELAY_FIRST_FLOOR') || 2000)
    let EXTRA_FLOOR_DELAY_FIRST_FLOOR = Number(localStorage.getItem('EXTRA_FLOOR_DELAY_FIRST_FLOOR') || 3000)

    let EXTRA_DELAY_BEFORE_CONFIRM_BATTLE = Number(localStorage.getItem('EXTRA_DELAY_BEFORE_CONFIRM_BATTLE') || 0)

    // dungeon delays
    let DELAY_FOR_TITANS_WALK = Number(localStorage.getItem('DELAY_FOR_TITANS_WALK') || 500) // after battle results confirmed titans walk to another lvl
    let DELAY_AFTER_CLICKING_AUTOBATTLE = Number(localStorage.getItem('DELAY_AFTER_CLICKING_AUTOBATTLE') || 500) // minimum duration of the battle
    let DELAY_AFTER_GATE_CLICKED = Number(localStorage.getItem('DELAY_AFTER_GATE_CLICKED') || 500) // delay after clicking on lvl gate, before rooms selection popup appeared
    let DELAY_AFTER_ROOM_CLICKED = Number(localStorage.getItem('DELAY_AFTER_ROOM_CLICKED') || 0) // delay between choosing the room and opening the battlefield
    let DELAY_AFTER_CLICKING_FLOOR_REWARD = Number(localStorage.getItem('DELAY_AFTER_CLICKING_FLOOR_REWARD') || 1000) // click on shield at the end of the floor on lvl5 or lvl10
    let DELAY_AFTER_FINISHING_FLOOR = Number(localStorage.getItem('DELAY_AFTER_FINISHING_FLOOR') || 1000) // click on accept gold for the floor, titans slowly walk to the next floor

    const COLORS_MATCH_THRESHOLD = 10
    let DEBUG_CLICKS = false

    const BUTTON_TEXT_RUN_DUNGEON = 'Run Dungeon'
    //const BUTTON_TEXT_STOP_DUNGEON = 'Stop Dungeon'

    const BUTTON_TEXT_RUN_CUSTOM = 'Run Macro'
    const BUTTON_TEXT_STOP_CUSTOM = 'Stop Macro'
    const BUTTON_TEXT_STOP_MACRO = 'Stop '

    const BUTTON_TEXT_RUN_REPEAT_CLICK = 'Start recording'
    const BUTTON_TEXT_ARMED_REPEAT_CLICK = 'Recording...'
    const BUTTON_TEXT_STOP_REPEAT_CLICK = 'Stop repeating'
    const BUTTON_TEXT_STOP_RECORDING = 'Stop recording'

    const MACRO_DUNGEON = 'dungeon'
    const MACRO_DAILY = 'daily'
    const MACRO_FRONTIER = 'frontier'
    const MACRO_REPEAT_CLICK = 'repeat_click'
    const LAST_MACRO_KEY = 'last_macro'

    const DEFAULT_ORDER = [
        //{ id: 'mixed', label: '⚡', background: 'linear-gradient(to bottom, #806104, #FFC107)', bColor: '#806104' },
        { id: 'mixed', label: '⚡', background: 'radial-gradient(circle,#806104,#ffffff)', bColor: '#806104' },
        { id: 'water', label: '💧', background: 'linear-gradient(to bottom, #104B7A, #2196F3)', bColor: '#104B7A' },
        { id: 'earth', label: '🍀', background: 'linear-gradient(to bottom, #265828, #4CAF50)', bColor: '#265828' },
        { id: 'fire', label: '🔥', background: 'linear-gradient(to bottom, #7A211B, #F44336)', bColor: '#7A211B' },
    ]


    // service actions
    const actionTitle = 1
    const actionDelay = 2
    const actionJump = 3
    const actionJumpIfScreen = 4
    const actionJumpIfNotScreen = 5

    // clicker
    const actionClick = 10
    const actionDragDrop = 11

    // actions with some logic
    const actionChooseRoom = 21
    const actionWaitForScreen = 22
    const actionInterruptIfColor = 24
    const actionInterruptIfNotColor = 25
    const actionCustom = 30 // {run: async () => {...}} - for a step that has to look before it acts


    // ======== screens (control pixels used to detect game state) ==========
    // ============ Home ===========
    const screenHome = [{"x":0.647452,"y":0.907678,"color":[236,237,200]}, {"x": 0.883876, "y": 0.053931, "color": [254,255,97]}]
    const screenGuild = [{"x": 0.273832, "y": 0.612474, "color": [72,39,0]}, {"x": 0.241437, "y": 0.297075, "color": [213,21,26]}]

    // ============ Dungeon ===========
    const screenLvl1 = [
        {"x": 0.695023, "y": 0.105830, "color": [226,226,235], "threshold": 20},
        {"x": 0.274401, "y": 0.193548, "color": [77,6,11]},
        {"x": 0.19337, "y": 0.209677, "color": [47,55,64]},
        {"x": 0.837937, "y": 0.211694, "color": [49,49,65]}
    ]
    const screenLvl234 = [
        {"x": 0.880535, "y": 0.194698, "color": [60,37,65]},
        {"x": 0.500000, "y": 0.104563, "color": [232,233,240]},
        {"x": 0.525480, "y": 0.156307, "color": [25,32,76]},
        {"x": 0.642439, "y": 0.211152, "color": [49,49,65]},
        {"x": 0.195489, "y": 0.211152, "color": [56,52,69]},
        {"x": 0.273727, "y": 0.251584, "color": [35,43,60]},
        {"x": 0.274884, "y": 0.228771, "color": [94,127,151]}
    ]
    const screenLvl789 = [
        {"x": 0.500000, "y": 0.104563, "color": [232,233,240]},
        {"x": 0.525480, "y": 0.156307, "color": [25,32,76]},
        {"x": 0.642439, "y": 0.211152, "color": [49,49,65]},
        {"x": 0.792818, "y": 0.207661, "color": [56,52,69]}
    ]
    const screenLvl5 = [
        {"x": 0.314815, "y": 0.107098, "color": [235,234,241]},
        {"x": 0.340852, "y": 0.117916, "color": [24,33,78]},
        {"x": 0.162072, "y": 0.211152, "color": [49,49,65]},
        {"x": 0.455305, "y": 0.211152, "color": [49,49,65]},
        {"x": 0.729745, "y": 0.479721, "color": [135,75,0], "threshold": 20}
    ]
    const screenFloor1Final = [
        {"x": 0.3163664839467502, "y": 0.1320754716981132, "color": [18,21,26]},
        {"x": 0.160401, "y": 0.209324, "color": [49,49,66]},
        {"x": 0.457811, "y": 0.209324, "color": [49,49,66]},
        {"x": 0.649958, "y": 0.300731, "color": [51,54,60]}
    ]
    const screenLvl6 = [
        {"x": 0.314815, "y": 0.107098, "color": [235,234,241]},
        {"x": 0.340852, "y": 0.117916, "color": [24,33,78]},
        {"x": 0.725982, "y": 0.192870, "color": [76,6,11]},
        {"x": 0.726273, "y": 0.173004, "color": [68,77,94]}
    ]
    const screenLvl0 = [
        {"x": 0.695023, "y": 0.105830, "color": [226,226,235], "threshold": 20},
        {"x": 0.669429, "y": 0.114919, "color": [31,38,86]},
        {"x": 0.349908, "y": 0.298387, "color": [49,54,60]},
        {"x": 0.197974, "y": 0.294355, "color": [52,58,64]},
        {"x": 0.277164, "y": 0.477823, "color": [144,78,0], "threshold": 20}
    ]
    const screenFloor2Final = [
        {"x": 0.6985121378230227, "y": 0.14408233276157806, "color": [20,22,28]},
        {"x": 0.274401, "y": 0.181452, "color": [57,70,93]},
        {"x": 0.838858, "y": 0.21371, "color": [49,49,65]}
    ]
    const popupOneRoomSelection = [
        {"x": 0.715877, "y": 0.093496, "color": [242,189,106]},
        {"x": 0.714699, "y": 0.098226, "color": [241,192,102]},
        {"x": 0.495396, "y": 0.106855, "color": [97,49,0]},
        {"x": 0.558011, "y": 0.633065, "color": [176,207,248]},
        // Measured on level 9 (22:19:20): a slightly taller one-room popup puts the brownish-gold
        // bottom rim [58,37,8] at (0.494,0.891) instead of dark interior [20,16,4] (d38 > 20).
        {"x": 0.494475, "y": 0.891129, "color": [20,16,4], "threshold": 45}
    ]
    const popupTwoRoomsSelection = [
        {"x": 0.876509, "y": 0.099593, "color": [241,196,107]},
        {"x": 0.876736, "y": 0.102028, "color": [244,203,113]},
        {"x": 0.500418, "y": 0.80713, "color": [16,14,4]},
        {"x": 0.370092, "y": 0.63894, "color": [179,204,245]},
        {"x": 0.494475, "y": 0.891129, "color": [20,16,4]}
    ]
    const screenBattlefield = [
        {"x": 0.039352, "y": 0.047529, "color": [234,203,151]},
        {"x":0.971216,"y":0.050813,"color":[243,197,107]}
    ]
    const popupBattleResult = [
        {"x": 0.60083, "y": 0.127563, "color": [137,1,0]},
        {"x": 0.497911, "y": 0.792505, "color": [46,125,192]}
    ]
    const popupBattleResult5Titans = [
        {"x": 0.544104, "y": 0.825203, "color": [51,132,202], "threshold": 30},
        {"x": 0.402971, "y": 0.825203, "color": [55,142,216], "threshold": 30},
        {"x": 0.54039, "y": 0.365854, "color": [33,28,41], "threshold": 10},
        {"x": 0.620241, "y": 0.357724, "color": [33,28,41], "threshold": 10},
        {"x": 0.542247, "y": 0.369919, "color": [33,28,41], "threshold": 10}
    ]

    const popupFloorReward = [
        {"x": 0.5, "y": 0.5, "color": [22,12,8]},
        {"x": 0.387636, "y": 0.403108, "color": [78,6,11]},
        {"x": 0.258145, "y": 0.264168, "color": [22,12,8]},
        {"x": 0.634921, "y": 0.567642, "color": [255,252,109]}
    ]
    // "ПОЗДРАВЛЯЕМ! Получены следующие предметы:" - the green "Получить" button and the panel around it
    const popupReward = [
        {"x": 0.451836, "y": 0.699651, "color": [77,171,30], "threshold": 30},
        {"x": 0.550293, "y": 0.699651, "color": [78,169,29], "threshold": 30},
        {"x": 0.451836, "y": 0.743888, "color": [61,159,23], "threshold": 30},
        {"x": 0.550293, "y": 0.743888, "color": [60,157,22], "threshold": 30},
        {"x": 0.308143, "y": 0.746217, "color": [87,48,161], "threshold": 20},
        {"x": 0.265567, "y": 0.280559, "color": [81,73,206], "threshold": 20},
        {"x": 0.733901, "y": 0.280559, "color": [183,71,73], "threshold": 20}
    ]

    // ============ Frontier ===========
    const screenFrontier = [
        {"x": 0.049190, "y": 0.434094, "color": [237,209,158]}
    ]
    const screenBattlePrep = [
        {"x": 0.841435, "y": 0.766195, "color": [65,158,28]}
    ]
    const screenLose = [
        {"x": 0.497106, "y": 0.251584, "color": [180,14,36]}
    ]
    const screenReorderTeams = [
        {"x": 0.499421, "y": 0.004436, "color": [3,6,9]}
    ]

    // ============ Expedition ===========
    const screenExpeditionOpened = [
        {"x": 0.721644, "y": 0.143219, "color": [24,12,8]}
    ]
    const screenValkyrieGift = [
        {"x": 0.659722, "y": 0.903676, "color": [73,158,22]}
    ]

    // ============ Hydra ===========
    const screenHydraNoMoreFairies = [
        {"x": 0.823495, "y": 0.067807, "color": [30,15,20]}
    ]

    // ============ Tower ===========
    const screenTowerChestAvailable = [
        {"x": 0.638889, "y": 0.731939, "color": [69, 166, 31]}
    ]
    const screenTowerRewardPopup = [
        {"x": 0.711806, "y": 0.900507, "color": [68,165,30]}
    ]

    // ============ Camp ===========
    const screenCampAttackButton = [
        {"x": 0.659722, "y": 0.493663, "color": [255,253,239]}
    ]
    const screenCampBattleTransition = [
        {"x": 0.500000, "y": 0.500000, "color": [0,0,0]}
    ]
    const screenCampPopupAttackButton = [
        {"x": 0.460648, "y": 0.756654, "color": [56,146,0]}
    ]
    const screenCampBattleEnd = [
        {"x": 0.860532, "y": 0.867554, "color": [92,192,35]}
    ]
    const screenCampSearchClosed = [
        {"x": 0.854167, "y": 0.527883, "color": [36,48,67]}
    ]

    // ============ Chest ===========
    const screenChestRewardPopup = [
        {"x": 0.381366, "y": 0.050697, "color": [255,250,187]}
    ]
    const screenFreeChestAvailable = [
        {"x": 0.409144, "y": 0.857414, "color": [169,255,190]}
    ]

    // ======== REMOTE CONTROL via own Telegram bot ==========
    let TELEGRAM_REMOTE_CONTROL = loadBoolSetting('TELEGRAM_REMOTE_CONTROL', false)
    let TELEGRAM_CONTROL_URL = localStorage.getItem('TELEGRAM_CONTROL_URL') || 'http://127.0.0.1:8765'
    let TELEGRAM_POLL_INTERVAL = Number(localStorage.getItem('TELEGRAM_POLL_INTERVAL') || 1000)
    let TELEGRAM_NOTIFY_EVERY_N_FLOORS = Number(localStorage.getItem('TELEGRAM_NOTIFY_EVERY_N_FLOORS') || 10) // отправлять сообщение в Telegram каждые N пройденных этажей
    const TELEGRAM_LAST_COMMAND_KEY = 'telegram_dungeon_last_command'

    // Отправляет произвольное сообщение в Telegram через локальный сервер.
    // ОЖИДАЕТСЯ, что локальный сервер (TELEGRAM_CONTROL_URL) умеет принимать
    // POST /notify с телом {message: "..."} и пересылать его в Telegram.
    async function sendTelegramNotify(message) {
        if (!TELEGRAM_REMOTE_CONTROL) {
            return
        }

        console.log('[Telegram] sending notify:', message)

        try {
            const response = await fetch(
                `${TELEGRAM_CONTROL_URL}/notify`,
                {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    cache: 'no-store',
                    body: JSON.stringify({ message })
                }
            )

            if (!response.ok) {
                console.log('[Telegram] notify server responded with error:', response.status, await response.text())
            } else {
                console.log('[Telegram] notify sent OK')
            }
        } catch (error) {
            console.log('[Telegram] notify failed:', error.message)
        }
    }

    function formatNowForTelegram() {
        return new Date().toLocaleString('ru-RU', { hour12: false })
    }


    // ========= CRASH HANDLERS =========
    // ----------------------- mmoebius
    // ugly workaround to check if errors occured
    // hwa displays an exception popup (class = 'error-card') in client if an error occures
    // we use that to continously check if an exception is fired since console.error not always includes something to handle
    async function checkError() {
        function resolveAfterDelay() {
            return new Promise((resolve) => {
                setTimeout(() => {
                    const errors = document.getElementsByClassName('error-card');
                    if(errors.length > 0) {
                        reloadPage('обнаружена ошибка на странице (error-card)', 'crash');
                    }
                    resolve("");
                }, 1000);
            });
        }
        while (true) {
            const result = await resolveAfterDelay();
        };
    }
    checkError();

    function processRequest(call) {
        //addError('Captured:' + JSON.stringify(call));
    }

    const ALLOWED_METHODS = new Set(['eternalStory_getState', 'dungeonGetInfo'])
    window.addEventListener('message', (event) => {
        if (
            event.source === window &&
            event.data?.source === 'hw-ext' &&
            event.data?.type === 'rpc-capture'
        ) {
            const payload = event.data.payload;
            for (const c of payload.calls) {
                if (ALLOWED_METHODS.has(c.method)) {
                    processRequest(c)
                }
            }
        }
    });

    // shows a placeholder hint in the toolbar's latest-log line when there's nothing logged yet
    function setLatestLogText(el, text) {
        if (text) {
            el.textContent = text
            el.title = text
            el.style.fontStyle = 'normal'
            el.style.color = '#bcd6f5'
        } else {
            el.textContent = 'Start by clicking "Run Macro"'
            el.title = ''
            el.style.fontStyle = 'italic'
            el.style.color = 'rgba(188, 214, 245, 0.8)'
        }
    }

    // navigator.clipboard is refused in some browsers and webviews (no permission, unfocused document),
    // and the copy buttons left that refusal unhandled - it landed in the error log as an error.
    // Fall back to selecting the text in a throwaway textarea and copying it the old way.
    async function copyToClipboard(text) {
        try {
            await navigator.clipboard.writeText(text)
            return true
        } catch {}
        const area = document.createElement('textarea')
        area.value = text
        Object.assign(area.style, { position: 'fixed', left: '-9999px', top: '0' })
        document.body.appendChild(area)
        area.select()
        let copied = false
        try { copied = document.execCommand('copy') } catch {}
        area.remove()
        return copied
    }

    const MAX_LOG_LINES = 100
    let persistLogsTimer = null

    // the throttled write below would be lost when the page reloads a moment later, and the lines
    // written right before a reload are exactly the ones worth keeping
    function persistLogsNow() {
        if (persistLogsTimer != null) {
            clearTimeout(persistLogsTimer)
            persistLogsTimer = null
        }
        if (!PRESERVE_LOG) return
        const container = document.getElementById('errorContainer')
        if (!container) return
        try {
            localStorage.setItem(PERSISTED_LOGS_KEY, JSON.stringify(Array.from(container.children).map(el => el.textContent)))
        } catch {}
    }

    window.addEventListener('pagehide', persistLogsNow)

    // keeps the last MAX_LOG_LINES lines as separate spans inside #errorContainer
    function addError(msg) {
        const container = document.getElementById('errorContainer')
        if (!container) return

        const now = new Date();
        const time = now.toTimeString().slice(0, 8);

        // the one-line status on the toolbar stays short; the panel line has room for a full
        // screen dump, which used to be chopped mid-point at 200 characters
        const shortMsg = msg.slice(0, 200);
        const text = "[" + time + "] " + msg.slice(0, 600);
        const span = document.createElement('div')
        span.textContent = text

        container.appendChild(span)

        while (container.children.length > MAX_LOG_LINES) {
            container.removeChild(container.firstChild)
        }

        container.scrollTop = container.scrollHeight

        const latestLogEl = document.getElementById('latestLogEl')
        if (latestLogEl) {
            setLatestLogText(latestLogEl, shortMsg)
        }

        // writing the whole panel on every line was fine at 20 lines; at MAX_LOG_LINES, with the
        // macro logging several lines a second, coalesce it into one write per second
        if (PRESERVE_LOG && persistLogsTimer == null) {
            persistLogsTimer = setTimeout(persistLogsNow, 1000)
        }
    }

    let macroErrorPopupEl = null
    function showMacroErrorPopup(message) {
        if (!macroErrorPopupEl) {
            macroErrorPopupEl = document.createElement('div')
            macroErrorPopupEl.id = 'macroErrorPopup'
            Object.assign(macroErrorPopupEl.style, {
                position: 'fixed',
                display: 'none',
                zIndex: '9999999',
                minWidth: '320px',
                maxWidth: '480px',
                padding: '16px',
                border: '1px solid rgb(212,161,110)',
                borderRadius: '10px',
                background: 'rgb(14,20,35)',
                boxShadow: '0 0 18px rgba(0,140,255,0.3)',
                color: '#d9ecff',
                fontSize: '14px',
                fontFamily: 'Trebuchet MS, Verdana, sans-serif',
                backdropFilter: 'blur(4px)'
            })

            const textEl = document.createElement('div')
            textEl.id = 'macroErrorPopupText'
            Object.assign(textEl.style, {
                marginBottom: '12px',
                wordBreak: 'break-word',
                whiteSpace: 'pre-line'
            })
            macroErrorPopupEl.appendChild(textEl)

            const okButton = document.createElement('button')
            okButton.textContent = 'OK'
            Object.assign(okButton.style, {
                display: 'block',
                marginLeft: 'auto',
                marginRight: 'auto',
                background: 'linear-gradient(180deg, #8bd0ff 0%, #2f7fc4 55%, #1a4f80 100%)',
                color: '#eef7ff',
                border: '1px solid #7ec8f2',
                borderRadius: '8px',
                padding: '4px 16px',
                fontWeight: 'bold',
                cursor: 'pointer',
                textShadow: '0 1px 2px rgba(0,0,0,0.7)',
                boxShadow: '0 0 10px rgba(80,180,255,0.3), inset 0 1px 0 rgba(255,255,255,0.25)',
                transition: '0.15s ease'
            })
            okButton.onmouseenter = () => {
                okButton.style.filter = 'brightness(1.12)'
            }
            okButton.onmouseleave = () => {
                okButton.style.filter = 'brightness(1)'
            }
            okButton.addEventListener('click', (e) => {
                e.stopPropagation()
                macroErrorPopupEl.style.display = 'none'
            })
            macroErrorPopupEl.appendChild(okButton)

            document.body.appendChild(macroErrorPopupEl)
        }

        macroErrorPopupEl.querySelector('#macroErrorPopupText').textContent = message

        const anchor = document.getElementById('dailyButton')
        if (anchor) {
            const rect = anchor.getBoundingClientRect()
            macroErrorPopupEl.style.left = `${rect.left}px`
            macroErrorPopupEl.style.top = `${rect.bottom + 6}px`
        }
        macroErrorPopupEl.style.display = 'block'
    }

    // reload reason counts (per MACRO_RELOAD_REASON_LABELS category), kept alongside MACRO_RELOAD_COUNT_KEY
    function getReloadReasonCounts() {
        try {
            const saved = JSON.parse(localStorage.getItem(MACRO_RELOAD_REASONS_KEY))
            if (saved && typeof saved === 'object') {
                return saved
            }
        } catch {}
        return {}
    }

    // counts reloads (total + per-reason) towards the results popup, notifies Telegram
    // reloadPage() records the reload reason, flushes logs, and reloads immediately.
    // Do not await Telegram here: when the local bridge is not running, a refused localhost fetch
    // stalls ~2s on Windows while Unity keeps allocating wasm memory toward the 4GB ceiling.
    // reloadInFlight guards against duplicate triggers firing before navigation tears down the page.
    let reloadInFlight = false
    function reloadPage(reason = 'unknown', category = 'other') {
        if (reloadInFlight) {
            return
        }
        reloadInFlight = true

        const count = (parseInt(localStorage.getItem(MACRO_RELOAD_COUNT_KEY), 10) || 0) + 1
        localStorage.setItem(MACRO_RELOAD_COUNT_KEY, String(count))

        const reasonCounts = getReloadReasonCounts()
        reasonCounts[category] = (reasonCounts[category] || 0) + 1
        localStorage.setItem(MACRO_RELOAD_REASONS_KEY, JSON.stringify(reasonCounts))

        diagLog('RELOAD/' + category, reason + ' | ' + describeWasmHeap())

        persistLogsNow()
        location.reload()
    }

    // ---------- crash classification ----------
    // the game is a Unity/WebGL build, so a fatal wasm error can surface through three different
    // channels: an uncaught 'error' event, a rejected promise or a plain console.error.
    // all three are funnelled through handleGameError() so they are classified the same way.
    const OOM_PATTERNS = [
        'OOM',
        'memory access out of bounds',
        'out of memory',
        'Out of Memory',
        'Cannot enlarge memory',
        'buffer allocation failed'
    ]
    const CRASH_PATTERNS = [
        'Internal Server Error',
        'RuntimeError',
        'Aborted(',
        'unreachable executed',
        'null function or function signature mismatch',
        'table index is out of bounds',
        // <build>.symbols.json[.gz] is the game's own debug-symbol file: its Unity loader downloads it
        // ONLY while formatting a stack trace, i.e. only after the game has already thrown.
        // So "Failed to download file .../xxx.symbols.json.gz" is a reliable crash marker even when
        // the exception itself never reaches the console (Unity prints it only after the symbols load).
        'symbols.json'
    ]

    // returns 'oom' / 'crash' for messages that mean the game is dead, null for everything else
    function classifyCrash(msg) {
        if (OOM_PATTERNS.some(p => msg.includes(p))) return 'oom'
        if (CRASH_PATTERNS.some(p => msg.includes(p))) return 'crash'
        return null
    }

    // a crash reported while the game is still booting is not worth a reload - the fresh page would
    // very likely crash the same way and we'd spin in a reload loop. Those cases are still recovered
    // (a bit later) by the macro's own wrong-screen retry, see RELOAD_PAGE_ON_FAILURE.
    const MIN_UPTIME_BEFORE_CRASH_RELOAD = 60000

    function handleGameError(source, msg) {
        if (!msg) return
        const category = classifyCrash(msg)
        diagLog(category ? source + '/' + category : source, msg, false)
        if (!category || !RELOAD_ON_GAME_CRASH) {
            addError(msg)
            return
        }
        if (performance.now() < MIN_UPTIME_BEFORE_CRASH_RELOAD) {
            addError('[' + source + '] краш при загрузке, без перезагрузки: ' + msg)
            return
        }
        addError('[' + source + '] ' + category + ': ' + msg)
        reloadPage('критическая ошибка (' + source + '): ' + msg.slice(0, 120), category)
    }

    // uncaught exceptions: in a Unity build these do NOT reach console.error until the symbols file
    // is downloaded and the stack is demangled - if that download fails the real message is lost,
    // so catch it here, where it is still intact
    window.addEventListener('error', (e) => {
        // resource load failures (<img>, <script>, ...) also fire this event and carry no message
        const msg = e.message || (e.error ? String(e.error) : '')
        handleGameError('window.onerror', msg)
    })

    window.addEventListener('unhandledrejection', (e) => {
        handleGameError('unhandledrejection', String(e.reason))
    });

    const originalError = console.error;
    console.error = function (...args) {
        handleGameError('console.error', args.map(a => (a && a.stack) ? a.stack : String(a)).join(' '))
        return originalError.apply(console, args);
    };

    // ---------- wasm heap ----------
    // The game dies of OOM every few minutes of farming and performance.memory shows nothing: that
    // counter only covers the JS heap, while the game lives in a WebAssembly heap invisible to it
    // (measured: JS heap flat at ~19% right up to the crash). The instance is not exposed on window
    // either, so grab the memory object where it cannot hide - as it is created, when it first grows,
    // or off the exports of the instantiated module.
    let wasmMemory = null
    let wasmMaxBytes = 0
    // This build declares no maximum, so nothing tells us where the ceiling is - but measurement
    // does: the heap climbs to 4080MB and dies there, every time. That is the hard limit of 32-bit
    // wasm (4GB of address space), not a browser setting, so no machine has more of it.
    const WASM32_MAX_BYTES = 4096 * 1048576

    try {
        const OriginalMemory = WebAssembly.Memory
        WebAssembly.Memory = new Proxy(OriginalMemory, {
            construct(target, args) {
                const memory = new target(...args)
                wasmMemory = memory
                // descriptors count 64KB pages
                if (args[0] && args[0].maximum) wasmMaxBytes = args[0].maximum * 65536
                return memory
            }
        })

        const originalGrow = OriginalMemory.prototype.grow
        OriginalMemory.prototype.grow = function (pages) {
            wasmMemory = this
            return originalGrow.call(this, pages)
        }

        for (const name of ['instantiate', 'instantiateStreaming']) {
            const original = WebAssembly[name]
            if (typeof original !== 'function') continue
            WebAssembly[name] = function (...args) {
                return original.apply(WebAssembly, args).then(result => {
                    const instance = result && result.instance ? result.instance : result
                    const memory = instance && instance.exports && instance.exports.memory
                    if (memory && typeof memory.grow === 'function') wasmMemory = memory
                    return result
                })
            }
        }
    } catch {}

    function wasmHeapBytes() {
        try {
            return wasmMemory ? wasmMemory.buffer.byteLength : 0
        } catch {
            return 0
        }
    }

    function wasmCeilingBytes() {
        return wasmMaxBytes || WASM32_MAX_BYTES
    }

    // "wasm 3810/4096 МБ (93%), потолок wasm32"
    function describeWasmHeap() {
        const bytes = wasmHeapBytes()
        if (!bytes) return 'wasm: не измерена'
        const usedMb = Math.round(bytes / 1048576)
        const max = wasmCeilingBytes()
        return 'wasm ' + usedMb + '/' + Math.round(max / 1048576) + ' МБ (' + Math.round(bytes / max * 100) + '%)' + (wasmMaxBytes ? '' : ', потолок wasm32')
    }

    // ---------- memory watchdog ----------
    // Reloading a little early is free - the macro resumes itself after a reload (see LAST_MACRO_KEY) -
    // while hitting the ceiling costs the battle in progress and leaves a dead "Halting program" tab.
    // Tune with localStorage.WASM_RELOAD_RATIO / MEMORY_RELOAD_RATIO; 0 disables that half.
    // At the measured growth rate the window between the threshold and the ceiling is ~15 seconds,
    // so a 15s poll landed on it at 95-100% - too late to be preventive. Reading byteLength is free.
    const MEMORY_CHECK_INTERVAL = 2000
    const JS_HEAP_CHECK_EVERY = 8
    const MEMORY_WARN_MARGIN = 0.15
    const MEMORY_RELOAD_RATIO = Number(localStorage.getItem('MEMORY_RELOAD_RATIO') || 0.85)
    // Measured: wasm heap jumps in 440-537MB chunks (85%->98%, 88%->99%, 86%->99%), so 0.93 left
    // only ~287MB before the 4096MB wasm32 ceiling and let a single spike crash the tab. 0.85 leaves
    // ~615MB of headroom for a clean preventive reload.
    const WASM_RELOAD_RATIO = Number(localStorage.getItem('WASM_RELOAD_RATIO') || 0.85)

    if (MEMORY_RELOAD_RATIO > 0 || WASM_RELOAD_RATIO > 0) {
        let jsHeapWarned = false
        let lastLoggedWasmMb = 0
        let tick = 0

        setInterval(() => {
            tick++
            const wasmBytes = wasmHeapBytes()
            if (wasmBytes) {
                const wasmMb = Math.round(wasmBytes / 1048576)
                // one line per 200MB of growth - enough to see the rate without flooding the log
                if (Math.abs(wasmMb - lastLoggedWasmMb) >= 200) {
                    lastLoggedWasmMb = wasmMb
                    diagLog('memory', describeWasmHeap())
                }
                if (WASM_RELOAD_RATIO > 0 && WASM_RELOAD_RATIO <= 1 &&
                    wasmBytes / wasmCeilingBytes() >= WASM_RELOAD_RATIO) {
                    reloadPage('профилактика OOM, ' + describeWasmHeap(), 'oom')
                    return
                }
            }

            if (tick % JS_HEAP_CHECK_EVERY === 0 && performance.memory && MEMORY_RELOAD_RATIO > 0 && MEMORY_RELOAD_RATIO <= 1) {
                const used = performance.memory.usedJSHeapSize
                const limit = performance.memory.jsHeapSizeLimit
                if (!limit) return

                const ratio = used / limit
                const asText = Math.round(used / 1048576) + '/' + Math.round(limit / 1048576) + ' МБ (' + Math.round(ratio * 100) + '%)'

                if (ratio >= MEMORY_RELOAD_RATIO) {
                    reloadPage('профилактика OOM, JS-куча ' + asText, 'oom')
                } else if (ratio >= MEMORY_RELOAD_RATIO - MEMORY_WARN_MARGIN && !jsHeapWarned) {
                    jsHeapWarned = true
                    addError('JS-куча ' + asText)
                }
            }
        }, MEMORY_CHECK_INTERVAL)
    }

    // ===== WAITING UNTIL GAME INITIALIZED =====
    // #gameCanvas is in the page's static HTML, so its presence says nothing about the game being up -
    // the old fixed 10s after it routinely fired while the game was still loading (memory still
    // climbing), and whatever the script measured then stuck for the whole session. Wait for the
    // game's own loader to go away and for the canvas to have a real size. GAME_LOAD_TIMEOUT keeps its
    // meaning from the Delays panel - the minimum wait - and a loader that never hides is given up on
    // after GAME_READY_MAX_WAIT.
    const GAME_READY_SETTLE = 3000
    const GAME_READY_MAX_WAIT = 90000
    const gameWaitStarted = Date.now()
    const check = setInterval(async () => {
        const canvas = document.getElementById('gameCanvas')
        if (!canvas) return

        const loader = document.getElementById('gameLoader')
        const loaderGone = !loader || getComputedStyle(loader).display === 'none'
        const rect = canvas.getBoundingClientRect()
        const ready = loaderGone && rect.width > 0 && rect.height > 0

        const elapsed = Date.now() - gameWaitStarted
        if ((ready && elapsed >= GAME_LOAD_TIMEOUT) || elapsed > GAME_READY_MAX_WAIT) {
            clearInterval(check)
            setTimeout(async () => await startMainScript(canvas), ready ? GAME_READY_SETTLE : 0)
        }
    }, 200)

    async function startMainScript(gameCanvas) {
        /// Send your ideas for improvements to HWA: Deidara/Phoenix Rebirth or to Discord: @int021h

        await sendTelegramNotify(`🚀 Скрипт запущен\nВремя: ${formatNowForTelegram()}`)

        let gameArea = gameCanvas.getBoundingClientRect()
        let canvasScaleX = gameCanvas.width / gameArea.width
        let canvasScaleY = gameCanvas.height / gameArea.height

        // Every coordinate - for reading pixels and for clicking - is derived from this measurement.
        // Taken once, a stale value put every read outside the picture (WebGL returns 0 there, hence
        // [0,0,0] at every point of every screen) and every click into a dead spot, for the whole
        // session. Re-measure every second and on resize; a zero-sized rect (canvas not laid out
        // yet) is ignored rather than turned into an infinite scale.
        function refreshGameGeometry() {
            const rect = gameCanvas.getBoundingClientRect()
            if (!(rect.width > 0 && rect.height > 0)) return
            gameArea = rect
            canvasScaleX = gameCanvas.width / rect.width
            canvasScaleY = gameCanvas.height / rect.height
        }
        refreshGameGeometry()
        setInterval(refreshGameGeometry, 1000)
        window.addEventListener('resize', refreshGameGeometry)

        function describeGameGeometry() {
            return 'канвас ' + gameCanvas.width + 'x' + gameCanvas.height +
                ', на экране ' + Math.round(gameArea.width) + 'x' + Math.round(gameArea.height) +
                ' в ' + Math.round(gameArea.left) + ',' + Math.round(gameArea.top) +
                ', масштаб ' + canvasScaleX.toFixed(2) + 'x' + canvasScaleY.toFixed(2)
        }

        // MACRO stuff

        let isRunningMacro = null

        // ======== TELEGRAM CONTROL =====================================================
        let telegramPollTimer = null
        let telegramPollRunning = false

        function telegramGetLastCommand() {
            return localStorage.getItem(TELEGRAM_LAST_COMMAND_KEY) || '0'
        }

        function telegramSetLastCommand(id) {
            localStorage.setItem(TELEGRAM_LAST_COMMAND_KEY, String(id))
        }

        async function telegramPoll() {
            if (telegramPollRunning) return
            telegramPollRunning = true

            try {
                const response = await fetch(
                    `${TELEGRAM_CONTROL_URL}/command?last=${encodeURIComponent(telegramGetLastCommand())}`,
                    {
                        method: 'GET',
                        cache: 'no-store'
                    }
                )

                if (!response.ok) {
                    return
                }

                const command = await response.json()

                if (!command || !command.id || !command.command) {
                    return
                }

                telegramSetLastCommand(command.id)

                console.log(
                    '[Telegram] command:',
                    command.command,
                    'id:',
                    command.id
                )

                if (command.command === 'start') {

                    // Не запускаем второй экземпляр Dungeon
                    if (isRunningMacro !== MACRO_DUNGEON) {
                        console.log('[Telegram] Starting Dungeon')
                        // ВАЖНО: не await'им - runDungeonMacro() работает часами,
                        // а await здесь заблокировал бы опрос команд (в т.ч. /stop)
                        // до самого завершения забега.
                        runDungeonMacro().catch((error) => {
                            console.log('[Dungeon] runDungeonMacro error:', error?.message || error)
                        })
                    }

                } else if (command.command === 'stop') {

                    // Останавливаем только если Dungeon действительно работает
                    if (isRunningMacro === MACRO_DUNGEON) {
                        console.log('[Telegram] Stopping Dungeon')

                        isRunningMacro = null

                        setActivated(dailyButton, false, BUTTON_TEXT_STOP_CUSTOM, BUTTON_TEXT_RUN_CUSTOM)
                        await releaseWakeLock()
                        await sendTelegramNotify(`⏹ Скрипт остановлен\nВремя: ${formatNowForTelegram()}`)
                    }
                }

            } catch (error) {
                // Telegram server может быть временно недоступен.
                // Не считаем это ошибкой игры.
                console.log('[Telegram] control unavailable:', error.message)
            } finally {
                telegramPollRunning = false
            }
        }

        async function startTelegramControl() {
            if (!TELEGRAM_REMOTE_CONTROL) {
                return
            }

            if (telegramPollTimer !== null) {
                return
            }

            // Получаем текущую команду Telegram,
            // но НЕ выполняем её.
            try {
                const response = await fetch(
                    `${TELEGRAM_CONTROL_URL}/status`,
                    {
                        method: 'GET',
                        cache: 'no-store'
                    }
                )

                if (response.ok) {
                    const status = await response.json()

                    if (status && status.id) {
                        telegramSetLastCommand(status.id)

                        console.log(
                            '[Telegram] Ignoring old command:',
                            status.command,
                            'id:',
                            status.id
                        )
                    }
                }

            } catch (error) {
                console.log(
                    '[Telegram] Initial sync unavailable:',
                    error.message
                )
            }

            telegramPollTimer = setInterval(
                telegramPoll,
                TELEGRAM_POLL_INTERVAL
            )
        }

        let lvlTitle = ""
        let delayFactor = Number(localStorage.getItem("delayFactor") || 1.0)

        // Pixel color picker
        const gl = gameCanvas.getContext('webgl2')
        const pixels = new Uint8Array(4)
        // Several readers can wait at once - the macro, "Log all clicks and colors", the recorder. With a
        // single slot, a second request overwrote the first, and whoever was waiting on it hung for good.
        let pendingReads = []
        const BLACK_READS_REPORT_AT = 20
        let blackReadsInARow = 0

        let isRecordingClicks = false
        let recordedClicks = []
        let recordingConfig = { repeats: 1000, delay: 300 }

        // ======== MACRO SESSION STATUS (time since start / reload count) ========
        let dailyButtonEl = null
        let macroTimerInterval = null

        //// =========== ELEMENTS PRIORITY =========== ////
        const STORAGE_KEY = 'elements_priority'
        let elementsOrder = loadOrder()
        function loadOrder() {
            try {
                const saved = JSON.parse(
                    localStorage.getItem(STORAGE_KEY)
                )
                if (!Array.isArray(saved)) {
                    return DEFAULT_ORDER
                }
                const mapped = saved
                    .map(id => DEFAULT_ORDER.find(x => x.id === id))
                    .filter(Boolean)
                if (mapped.length !== DEFAULT_ORDER.length) {
                    return DEFAULT_ORDER
                }
                return mapped
            } catch {
                return DEFAULT_ORDER
            }
        }

        function saveOrder() {
            localStorage.setItem(
                STORAGE_KEY,
                JSON.stringify(elementsOrder.map(x => x.id))
            )
        }

        function formatDuration(ms) {
            const totalSeconds = Math.max(0, Math.floor(ms / 1000))
            const hours = Math.floor(totalSeconds / 3600)
            const minutes = Math.floor((totalSeconds % 3600) / 60)
            const seconds = totalSeconds % 60
            if (hours > 0) return `${hours}h ${minutes}m ${seconds}s`
            if (minutes > 0) return `${minutes}m ${seconds}s`
            return `${seconds}s`
        }

        function updateMacroStatusDisplay() {
            if (dailyButtonEl && dailyButtonEl.dataset.baseLabel) {
                const startTime = parseInt(localStorage.getItem(MACRO_SESSION_START_KEY), 10)
                const duration = Number.isFinite(startTime) ? formatDuration(Date.now() - startTime) : '0s'
                dailyButtonEl.textContent = `${dailyButtonEl.dataset.baseLabel} ${duration}`
            }
        }

        const MIN_RUNTIME_FOR_RESULTS_POPUP_MS = 60000
        function ranLongEnoughForResultsPopup() {
            const startTime = parseInt(localStorage.getItem(MACRO_SESSION_START_KEY), 10)
            return Number.isFinite(startTime) && (Date.now() - startTime) >= MIN_RUNTIME_FOR_RESULTS_POPUP_MS
        }

        function getMacroSessionSummary() {
            const startTime = parseInt(localStorage.getItem(MACRO_SESSION_START_KEY), 10)
            const reloads = parseInt(localStorage.getItem(MACRO_RELOAD_COUNT_KEY), 10) || 0
            const duration = Number.isFinite(startTime) ? formatDuration(Date.now() - startTime) : '0s'
            const reasonCounts = getReloadReasonCounts()
            const reasonLines = Object.keys(RELOAD_REASON_LABELS)
                .map(key => `  ${RELOAD_REASON_LABELS[key]}: ${reasonCounts[key] || 0}`)
                .join('\n')
            return `Time elapsed: ${duration}\nReloads: ${reloads}\n${reasonLines}`
        }

        // isResume: true when a macro is being auto-continued after a page reload,
        // as opposed to a fresh start requested by the user - only a fresh start resets the counters
        function startMacroSession(isResume = false) {
            if (!isResume) {
                localStorage.setItem(MACRO_SESSION_START_KEY, String(Date.now()))
                localStorage.setItem(MACRO_RELOAD_COUNT_KEY, '0')
                localStorage.setItem(MACRO_RELOAD_REASONS_KEY, '{}')
            }
            if (macroTimerInterval == null) {
                macroTimerInterval = setInterval(updateMacroStatusDisplay, 1000)
            }
            updateMacroStatusDisplay()
        }

        function stopMacroSession() {
            localStorage.setItem(LAST_MACRO_KEY, null)

            if (macroTimerInterval != null) {
                clearInterval(macroTimerInterval)
                macroTimerInterval = null
            }
            updateMacroStatusDisplay()
        }

        async function releaseWakeLock() {
            stopMacroSession()
            if (wakeLock != null) {
                await wakeLock.release()
                wakeLock = null
            }
        }

        async function sleep(ms, macro = null) {
            if (reloadInFlight) await new Promise(() => {}) // see runActions: a reload is on its way
            const time = Math.round(ms * delayFactor)
            if (macro == null) {
                return new Promise(r => setTimeout(r, time))
            } else {
                return new Promise(resolve => {
                    const start = Date.now()
                    const check = () => {
                        if (macro == null && isRunningMacro == null) {
                            resolve(false)
                            return;
                        } else if (isRunningMacro != macro) {
                            resolve(false)
                            return
                        }
                        if (Date.now() - start >= time) {
                            resolve(true)
                            return
                        }
                        setTimeout(check, 100)
                    }
                    check()
                })
            }
        }

        // The drawing buffer (preserveDrawingBuffer: false) only holds a picture between the game
        // drawing a frame and the browser presenting it; outside that window it reads as pure black.
        // The script used to read from its own requestAnimationFrame hook, which only works if that
        // callback runs right after the game's. With the current build it did not: reads came back
        // [0,0,0] at every point, even at coordinates taken straight from a mouse click - although
        // tools/hwa_recorder.js measured the game drawing every single frame. Reading right after the
        // game's own draw calls was never black (0 of ~420 checks) and matched every dungeon screen.
        // So that is how it reads now: the first draw of a frame queues a microtask, which runs once
        // the game has finished the frame and before the browser presents it.
        const READ_FALLBACK_MS = 1000
        let readQueued = false
        // false when the last batch was read by the fallback timer, i.e. from whatever was left in the
        // buffer rather than a frame the game had just drawn - usually an empty, black one
        let lastReadFromFrame = true

        function serviceRead(fromFrame = false) {
            readQueued = false
            if (!pendingReads.length) return
            lastReadFromFrame = fromFrame
            const batch = pendingReads.splice(0)

            // read the screen itself, whatever the game left bound for its own work
            const readFramebuffer = gl.getParameter(gl.READ_FRAMEBUFFER_BINDING)
            const packBuffer = gl.getParameter(gl.PIXEL_PACK_BUFFER_BINDING)
            if (readFramebuffer) gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null)
            if (packBuffer) gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null)

            let results
            try {
                results = batch.map(req => {
                    if (req.rect) {
                        const { fx1, fy1, fx2, fy2 } = req.rect
                        const cw = gl.canvas.width
                        const ch = gl.canvas.height
                        const x0 = Math.max(0, Math.floor(fx1 * cw))
                        const y0 = Math.max(0, Math.floor(fy1 * ch))
                        const x1 = Math.min(cw, Math.ceil(fx2 * cw))
                        const y1 = Math.min(ch, Math.ceil(fy2 * ch))
                        const w = Math.max(0, x1 - x0)
                        const h = Math.max(0, y1 - y0)
                        if (w === 0 || h === 0) return { w: 0, h: 0, data: new Uint8Array(0), fromFrame }
                        const data = new Uint8Array(w * h * 4)
                        const packAlign = gl.getParameter(gl.PACK_ALIGNMENT)
                        const packRowLen = gl.getParameter(gl.PACK_ROW_LENGTH)
                        const packSkipPx = gl.getParameter(gl.PACK_SKIP_PIXELS)
                        const packSkipRows = gl.getParameter(gl.PACK_SKIP_ROWS)
                        if (packAlign !== 4) gl.pixelStorei(gl.PACK_ALIGNMENT, 4)
                        if (packRowLen !== 0) gl.pixelStorei(gl.PACK_ROW_LENGTH, 0)
                        if (packSkipPx !== 0) gl.pixelStorei(gl.PACK_SKIP_PIXELS, 0)
                        if (packSkipRows !== 0) gl.pixelStorei(gl.PACK_SKIP_ROWS, 0)
                        try {
                            gl.readPixels(x0, ch - y1, w, h, gl.RGBA, gl.UNSIGNED_BYTE, data)
                        } catch {
                            return null
                        } finally {
                            if (packAlign !== 4) gl.pixelStorei(gl.PACK_ALIGNMENT, packAlign)
                            if (packRowLen !== 0) gl.pixelStorei(gl.PACK_ROW_LENGTH, packRowLen)
                            if (packSkipPx !== 0) gl.pixelStorei(gl.PACK_SKIP_PIXELS, packSkipPx)
                            if (packSkipRows !== 0) gl.pixelStorei(gl.PACK_SKIP_ROWS, packSkipRows)
                        }
                        return { w, h, data, fromFrame }
                    }
                    return req.coords.map(([x, y]) => {
                        gl.readPixels(x, gl.canvas.height - y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixels)
                        return [pixels[0], pixels[1], pixels[2]]
                    })
                })
            } finally {
                if (packBuffer) gl.bindBuffer(gl.PIXEL_PACK_BUFFER, packBuffer)
                if (readFramebuffer) gl.bindFramebuffer(gl.READ_FRAMEBUFFER, readFramebuffer)
            }

            batch.forEach((req, i) => {
                if (req.rect) {
                    req.resolve(results[i])
                    return
                }
                const colors = results[i]
                // a real screen is never pure black at every sampled point, read after read
                if (!document.hidden && colors.length && colors.every(c => c[0] === 0 && c[1] === 0 && c[2] === 0)) {
                    blackReadsInARow++
                    if (blackReadsInARow === BLACK_READS_REPORT_AT) {
                        diagLog('render', 'все пиксели читаются как [0,0,0] при видимой вкладке, ' + BLACK_READS_REPORT_AT +
                            ' чтений подряд. ' + describeGameGeometry() + '. Пример координат чтения: ' +
                            req.coords.slice(0, 2).map(([cx, cy]) => '(' + Math.round(cx) + ',' + Math.round(cy) + ')').join(' '))
                    }
                } else {
                    blackReadsInARow = 0
                }
                req.resolve(colors)
            })
        }

        const glProto = WebGL2RenderingContext.prototype
        for (const name of ['drawElements', 'drawArrays', 'drawElementsInstanced', 'drawArraysInstanced', 'drawRangeElements', 'blitFramebuffer']) {
            const original = glProto[name]
            if (typeof original !== 'function') continue
            glProto[name] = function (...args) {
                const result = original.apply(this, args)
                if (pendingReads.length && !readQueued && this === gl) {
                    readQueued = true
                    queueMicrotask(() => serviceRead(true))
                }
                return result
            }
        }

        function readColorsAtCoords(coords) {
            return new Promise(resolve => {
                const req = { coords, resolve }
                pendingReads.push(req)
                // a game that draws nothing for a whole second (frozen, hidden tab) would otherwise
                // leave the read hanging forever; read whatever is there instead, as before
                setTimeout(() => {
                    if (pendingReads.includes(req)) serviceRead()
                }, READ_FALLBACK_MS)
            })
        }

        function readRegion(fx1, fy1, fx2, fy2) {
            return new Promise(resolve => {
                const req = { rect: { fx1, fy1, fx2, fy2 }, resolve }
                pendingReads.push(req)
                setTimeout(() => {
                    if (pendingReads.includes(req)) serviceRead()
                }, READ_FALLBACK_MS)
            })
        }

        // ============ DUNGEON BATTLES COUNTER (100-battle limit) ============
        // The dungeon HUD shows "[cyan ticket icon] N/100 [+]" in the top-right corner next to the
        // exit button. Rather than pinning fixed pixels for the digits (which shift as the centered
        // text shrinks from "100/100" to "0/100" and across aspect ratios/DPR), locate the green '+'
        // circle and cyan ticket icon inside one small WebGL region, lock to the dark pill's gold top
        // and bottom borders, segment glyphs by connected components, find '/', and check whether the
        // numerator is a single '0' (structurally and against the live '0' glyphs in "/100").
        const DUNGEON_COUNTER_ROI = { fx1: 0.74, fy1: 0.03, fx2: 0.94, fy2: 0.13 }

        function histogramPercentile(hist, total, p) {
            if (!total) return 0
            const target = Math.floor((total - 1) * p)
            let acc = 0
            for (let v = 0; v < 256; v++) {
                acc += hist[v]
                if (acc > target) return v
            }
            return 255
        }

        function findMaskComponents(mask, w, h, connect8 = true) {
            const visited = new Uint8Array(w * h)
            const comps = []
            const qx = new Int32Array(w * h)
            const qy = new Int32Array(w * h)
            const dirs = connect8
                ? [[-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [1, -1], [-1, 1], [1, 1]]
                : [[-1, 0], [1, 0], [0, -1], [0, 1]]

            for (let y = 0; y < h; y++) {
                for (let x = 0; x < w; x++) {
                    const start = y * w + x
                    if (!mask[start] || visited[start]) continue
                    visited[start] = 1
                    let head = 0, tail = 0
                    qx[tail] = x; qy[tail] = y; tail++
                    let minX = x, maxX = x, minY = y, maxY = y
                    while (head < tail) {
                        const cx = qx[head], cy = qy[head]; head++
                        if (cx < minX) minX = cx
                        if (cx > maxX) maxX = cx
                        if (cy < minY) minY = cy
                        if (cy > maxY) maxY = cy
                        for (let d = 0; d < dirs.length; d++) {
                            const nx = cx + dirs[d][0], ny = cy + dirs[d][1]
                            if (nx < 0 || nx >= w || ny < 0 || ny >= h) continue
                            const ni = ny * w + nx
                            if (mask[ni] && !visited[ni]) {
                                visited[ni] = 1
                                qx[tail] = nx; qy[tail] = ny; tail++
                            }
                        }
                    }
                    const bw = maxX - minX + 1
                    const bh = maxY - minY + 1
                    const glyphPixels = new Uint8Array(bw * bh)
                    for (let i = 0; i < tail; i++) {
                        glyphPixels[(qy[i] - minY) * bw + (qx[i] - minX)] = 1
                    }
                    comps.push({
                        minX, maxX, minY, maxY,
                        w: bw,
                        h: bh,
                        count: tail,
                        cx: (minX + maxX) / 2,
                        cy: (minY + maxY) / 2,
                        pixels: glyphPixels
                    })
                }
            }
            return comps
        }

        function isCounterSlashGlyph(g) {
            const aspect = g.w / g.h
            if (aspect < 0.18 || aspect > 0.72) return false
            const { w, h, pixels: gp } = g
            let tl = 0, tlN = 0, tr = 0, trN = 0, bl = 0, blN = 0, br = 0, brN = 0
            let topSumX = 0, topCount = 0, botSumX = 0, botCount = 0
            for (let y = 0; y < h; y++) {
                const ny = (y + 0.5) / h
                for (let x = 0; x < w; x++) {
                    const nx = (x + 0.5) / w
                    const v = gp[y * w + x]
                    if (ny <= 0.35) {
                        if (v) { topSumX += nx; topCount++ }
                        if (nx <= 0.35) { tlN++; tl += v }
                        if (nx >= 0.60) { trN++; tr += v }
                    }
                    if (ny >= 0.65) {
                        if (v) { botSumX += nx; botCount++ }
                        if (nx <= 0.40) { blN++; bl += v }
                        if (nx >= 0.65) { brN++; br += v }
                    }
                }
            }
            if (!topCount || !botCount || !tlN || !trN || !blN || !brN) return false
            return (tl / tlN) <= 0.08 && (br / brN) <= 0.08 &&
                (tr / trN) >= 0.25 && (bl / blN) >= 0.25 &&
                (topSumX / topCount - botSumX / botCount) >= 0.32
        }

        function isCounterZeroGlyph(g) {
            const { w, h, pixels: gp } = g
            const aspect = w / h
            if (aspect < 0.35 || aspect > 0.85) return false

            // In this bold condensed font each side stroke is ~32% of the width, so the central
            // hollow channel occupies nx in [0.40, 0.60], ny in [0.35, 0.65].
            let centerInk = 0, centerN = 0
            let topInk = 0, topN = 0
            let botInk = 0, botN = 0
            let leftWallRows = 0, rightWallRows = 0, midRows = 0

            for (let y = 0; y < h; y++) {
                const ny = (y + 0.5) / h
                let hasLeft = false, hasRight = false
                for (let x = 0; x < w; x++) {
                    const nx = (x + 0.5) / w
                    const v = gp[y * w + x]
                    if (ny >= 0.35 && ny <= 0.65 && nx >= 0.40 && nx <= 0.60) {
                        centerN++; centerInk += v
                    }
                    if (ny <= 0.22 && nx >= 0.20 && nx <= 0.80) {
                        topN++; topInk += v
                    }
                    if (ny >= 0.78 && nx >= 0.20 && nx <= 0.80) {
                        botN++; botInk += v
                    }
                    if (ny >= 0.22 && ny <= 0.78) {
                        if (nx <= 0.38 && v) hasLeft = true
                        if (nx >= 0.62 && v) hasRight = true
                    }
                }
                if (ny >= 0.22 && ny <= 0.78) {
                    midRows++
                    if (hasLeft) leftWallRows++
                    if (hasRight) rightWallRows++
                }
            }
            if (!centerN || centerInk / centerN > 0.12) return false
            if (!topN || topInk / topN < 0.35) return false
            if (!botN || botInk / botN < 0.35) return false
            if (!midRows || leftWallRows / midRows < 0.85 || rightWallRows / midRows < 0.85) return false

            // Enclosed hole topology (4-connected background inside 1px-padded bounding box):
            // '0' has exactly one tall centered hole; 1/2/3/5/7 have 0, 8 has 2, 4/6/9 have a small off-center hole.
            const pw = w + 2, ph = h + 2
            const inv = new Uint8Array(pw * ph)
            inv.fill(1)
            for (let y = 0; y < h; y++) {
                for (let x = 0; x < w; x++) {
                    if (gp[y * w + x]) inv[(y + 1) * pw + (x + 1)] = 0
                }
            }
            const bgComps = findMaskComponents(inv, pw, ph, false)
            const minHoleArea = Math.max(2, Math.round(w * h * 0.03))
            const holes = bgComps.filter(c =>
                c.minX > 0 && c.maxX < pw - 1 && c.minY > 0 && c.maxY < ph - 1 && c.count >= minHoleArea
            )
            if (holes.length !== 1) return false

            const hole = holes[0]
            const holeHFrac = hole.h / h
            const holeCyFrac = (hole.cy - 1) / h
            return holeHFrac >= 0.40 && holeCyFrac >= 0.36 && holeCyFrac <= 0.64
        }

        function counterGlyphIoU(a, b) {
            const gw = 12, gh = 20
            let inter = 0, union = 0
            for (let y = 0; y < gh; y++) {
                const ay = Math.min(a.h - 1, Math.floor((y + 0.5) * a.h / gh))
                const by = Math.min(b.h - 1, Math.floor((y + 0.5) * b.h / gh))
                for (let x = 0; x < gw; x++) {
                    const ax = Math.min(a.w - 1, Math.floor((x + 0.5) * a.w / gw))
                    const bx = Math.min(b.w - 1, Math.floor((x + 0.5) * b.w / gw))
                    const va = a.pixels[ay * a.w + ax]
                    const vb = b.pixels[by * b.w + bx]
                    if (va && vb) inter++
                    if (va || vb) union++
                }
            }
            return union ? inter / union : 0
        }

        function analyzeDungeonBattlesCounter(region) {
            if (!region || !region.fromFrame) return null
            const { w, h, data } = region
            if (w < 40 || h < 15) return null

            const idxAt = (x, y) => ((h - 1 - y) * w + x) * 4

            // 1. Locate the green '+' circle button on the right side of the counter pill
            const greenMask = new Uint8Array(w * h)
            for (let y = 0; y < h; y++) {
                for (let x = 0; x < w; x++) {
                    const i = idxAt(x, y)
                    const r = data[i], g = data[i + 1], b = data[i + 2]
                    if (g >= 105 && g - r >= 30 && g - b >= 40) greenMask[y * w + x] = 1
                }
            }
            const greenComps = findMaskComponents(greenMask, w, h, true).filter(c => {
                if (c.h < Math.max(8, h * 0.20) || c.h > h * 0.75) return false
                const ar = c.w / c.h
                if (ar < 0.65 || ar > 1.50) return false
                if (c.count < c.w * c.h * 0.22) return false
                const cx = Math.round(c.cx), cy = Math.round(c.cy)
                const rad = Math.max(1, Math.round(c.h * 0.14))
                for (let dy = -rad; dy <= rad; dy++) {
                    for (let dx = -rad; dx <= rad; dx++) {
                        const xx = cx + dx, yy = cy + dy
                        if (xx < 0 || xx >= w || yy < 0 || yy >= h) continue
                        const i = idxAt(xx, yy)
                        if (data[i] >= 160 && data[i + 1] >= 160 && data[i + 2] >= 130) return true
                    }
                }
                return false
            })
            if (!greenComps.length) return null
            greenComps.sort((a, b) => b.count - a.count)
            const plus = greenComps[0]
            const plusH = plus.h
            const plusCy = plus.cy

            // 2. Locate the cyan/blue dungeon ticket icon to the left of the green '+'
            const iconSearchX1 = Math.max(0, Math.floor(plus.minX - plusH * 6.5))
            const iconSearchX2 = Math.max(iconSearchX1, Math.floor(plus.minX - plusH * 1.5))
            const iconSearchY1 = Math.max(0, Math.floor(plusCy - plusH * 1.1))
            const iconSearchY2 = Math.min(h - 1, Math.ceil(plusCy + plusH * 1.1))
            const isw = iconSearchX2 - iconSearchX1 + 1
            const ish = iconSearchY2 - iconSearchY1 + 1
            if (isw < 4 || ish < 6) return null

            const cyanMask = new Uint8Array(isw * ish)
            for (let y = 0; y < ish; y++) {
                for (let x = 0; x < isw; x++) {
                    const i = idxAt(iconSearchX1 + x, iconSearchY1 + y)
                    const r = data[i], g = data[i + 1], b = data[i + 2]
                    if (b >= 135 && g >= 115 && b - r >= 35) cyanMask[y * isw + x] = 1
                }
            }
            const cyanComps = findMaskComponents(cyanMask, isw, ish, true).filter(c =>
                c.h >= plusH * 0.40 && c.count >= plusH * plusH * 0.12
            )
            if (!cyanComps.length) return null
            cyanComps.sort((a, b) => b.count - a.count)
            const icon = cyanComps[0]
            const iconRightX = iconSearchX1 + icon.maxX
            const rawPillW = plus.minX - iconRightX
            if (rawPillW < plusH * 2.0 || rawPillW > plusH * 6.5) return null

            // Inset horizontally past the icon's silver rim and the '+' circle's gold rim
            const pillX1 = Math.min(w - 2, iconRightX + Math.max(3, Math.round(plusH * 0.18)))
            const pillX2 = Math.max(pillX1 + 4, plus.minX - Math.max(4, Math.round(plusH * 0.30)))
            const pw = pillX2 - pillX1 + 1
            if (pw < 20) return null

            // Lock vertically to the pill's top and bottom gold borders via 35th-percentile row brightness
            const rowHist = new Uint32Array(256)
            const rowP35 = (y) => {
                rowHist.fill(0)
                for (let x = pillX1; x <= pillX2; x++) {
                    const i = idxAt(x, y)
                    rowHist[Math.max(data[i], data[i + 1], data[i + 2])]++
                }
                return histogramPercentile(rowHist, pw, 0.35)
            }
            const midY = Math.min(h - 1, Math.max(0, Math.round(plusCy)))
            const bgMid = rowP35(midY)
            if (bgMid > 75) return null

            const borderCut = bgMid + 35
            let topBorder = Math.max(0, Math.floor(plusCy - plusH * 0.70))
            for (let y = midY; y >= topBorder; y--) {
                if (rowP35(y) > borderCut) { topBorder = y; break }
            }
            let botBorder = Math.min(h - 1, Math.ceil(plusCy + plusH * 0.75))
            for (let y = midY; y <= botBorder; y++) {
                if (rowP35(y) > borderCut) { botBorder = y; break }
            }
            const padY = Math.max(1, Math.round(plusH * 0.08))
            const pillY1 = topBorder + padY
            const pillY2 = botBorder - padY
            const ph = pillY2 - pillY1 + 1
            if (ph < Math.max(10, Math.round(plusH * 0.60))) return null

            // 3. Per-channel background estimation and color-agnostic binarization (handles white, red, orange, gray digits)
            const histR = new Uint32Array(256)
            const histG = new Uint32Array(256)
            const histB = new Uint32Array(256)
            const pillCount = pw * ph
            for (let y = pillY1; y <= pillY2; y++) {
                for (let x = pillX1; x <= pillX2; x++) {
                    const i = idxAt(x, y)
                    histR[data[i]]++
                    histG[data[i + 1]]++
                    histB[data[i + 2]]++
                }
            }
            const bgR = histogramPercentile(histR, pillCount, 0.30)
            const bgG = histogramPercentile(histG, pillCount, 0.30)
            const bgB = histogramPercentile(histB, pillCount, 0.30)
            if (Math.max(bgR, bgG, bgB) > 75) return null

            const deltas = new Uint8Array(pillCount)
            const histD = new Uint32Array(256)
            for (let y = 0; y < ph; y++) {
                for (let x = 0; x < pw; x++) {
                    const i = idxAt(pillX1 + x, pillY1 + y)
                    const d = Math.max(0, Math.min(255, Math.max(data[i] - bgR, data[i + 1] - bgG, data[i + 2] - bgB)))
                    deltas[y * pw + x] = d
                    histD[d]++
                }
            }
            const fgPeak = histogramPercentile(histD, pillCount, 0.98)
            if (fgPeak < 85) return null
            const thresh = Math.max(60, Math.min(115, Math.round(fgPeak * 0.42)))

            const textMask = new Uint8Array(pillCount)
            for (let i = 0; i < pillCount; i++) {
                if (deltas[i] >= thresh) textMask[i] = 1
            }

            // 4. Connected-component glyph segmentation
            const minGlyphH = Math.max(6, ph * 0.40)
            const minGlyphArea = Math.max(6, Math.round(ph * 0.4))
            const glyphs = findMaskComponents(textMask, pw, ph, true)
                .filter(c => c.h >= minGlyphH && c.count >= minGlyphArea)
                .sort((a, b) => a.cx - b.cx)
            if (glyphs.length < 3) return null

            // Guardrail: refuse to judge if a full-height glyph is clipped against the left/right crop edge
            if (glyphs[0].minX === 0 || glyphs[glyphs.length - 1].maxX === pw - 1) return null

            // 5. Find the single '/' separator
            const slashIndices = []
            for (let i = 1; i < glyphs.length - 1; i++) {
                if (isCounterSlashGlyph(glyphs[i])) slashIndices.push(i)
            }
            if (slashIndices.length !== 1) return null

            const slashIdx = slashIndices[0]
            const leftGlyphs = glyphs.slice(0, slashIdx)
            const rightGlyphs = glyphs.slice(slashIdx + 1)
            if (leftGlyphs.length < 1 || rightGlyphs.length < 2) return null

            // 6. Strict '0' check (+ live-frame IoU check against the '0' glyphs in "/100")
            let isZero = false
            let bestIoU = null
            const refZeros = rightGlyphs.filter(rg => isCounterZeroGlyph(rg))
            if (leftGlyphs.length === 1) {
                const g = leftGlyphs[0]
                if (isCounterZeroGlyph(g)) {
                    if (refZeros.length > 0) {
                        bestIoU = 0
                        for (const ref of refZeros) {
                            const hDiff = Math.abs(g.h - ref.h) / ref.h
                            const wDiff = Math.abs(g.w - ref.w) / ref.w
                            if (hDiff <= 0.25 && wDiff <= 0.30) {
                                const iou = counterGlyphIoU(g, ref)
                                if (iou > bestIoU) bestIoU = iou
                            }
                        }
                        isZero = bestIoU >= 0.68
                    } else {
                        isZero = true
                    }
                }
            }

            return {
                isZero,
                leftDigits: leftGlyphs.length,
                rightDigits: rightGlyphs.length,
                refZerosCount: refZeros.length,
                bestIoU,
                thresh,
                bg: [bgR, bgG, bgB]
            }
        }

        async function readDungeonBattlesCounter() {
            const { fx1, fy1, fx2, fy2 } = DUNGEON_COUNTER_ROI
            const region = await readRegion(fx1, fy1, fx2, fy2)
            return analyzeDungeonBattlesCounter(region)
        }

        // ============ RECORDER ============
        // tools/hwa_recorder.js built in, for players who will not open DevTools - and a tablet has none.
        // Records the screens as the macro's own signatures see them, every tap with its coordinates and
        // colour, drags, marks the player types in, and a colour grid for screens nothing matches. It
        // resumes by itself after a page reload until stopped, so a reload mid-walkthrough loses nothing.
        const REC_LOG_KEY = 'recLog'
        const REC_ON_KEY = 'recOn'
        const REC_MAX_LINES = 3000
        const REC_SCREEN_EVERY_MS = 2000
        const REC_GRID_COLS = 6
        const REC_GRID_ROWS = 4
        const REC_SCREENS = {
            screenHome, screenGuild, screenLvl1, screenLvl234, screenLvl789, screenLvl5, screenFloor1Final, screenLvl6,
            screenLvl0, screenFloor2Final, popupOneRoomSelection, popupTwoRoomsSelection, screenBattlefield, popupBattleResult,
            popupBattleResult5Titans, popupFloorReward, popupReward, screenFrontier, screenBattlePrep, screenLose, screenReorderTeams,
            screenExpeditionOpened, screenValkyrieGift, screenHydraNoMoreFairies, screenTowerChestAvailable, screenTowerRewardPopup,
            screenCampAttackButton, screenCampBattleTransition, screenCampPopupAttackButton, screenCampBattleEnd,
            screenCampSearchClosed, screenChestRewardPopup, screenFreeChestAvailable
        }
        const REC_GRID = []
        for (let row = 0; row < REC_GRID_ROWS; row++) {
            for (let col = 0; col < REC_GRID_COLS; col++) {
                REC_GRID.push({ x: (col + 0.5) / REC_GRID_COLS, y: (row + 0.5) / REC_GRID_ROWS })
            }
        }

        let recLines = []
        try { recLines = JSON.parse(localStorage.getItem(REC_LOG_KEY)) || [] } catch {}
        let recOn = false
        let recStartedAt = 0
        let recTimer = null
        let recBusy = false
        let recLastScreenKey = null
        let recLastGrid = null
        let recLastGeometry = ''
        let recCurrentScreen = ''
        let recPointer = null
        let recPersistTimer = null
        const recScreensSeen = {}

        function recAdd(kind, text) {
            recLines.push(new Date().toLocaleTimeString('ru-RU', { hour12: false }) + ' [' + kind + '] ' + text)
            if (recLines.length > REC_MAX_LINES) recLines.splice(0, recLines.length - REC_MAX_LINES)
            if (recPersistTimer == null) recPersistTimer = setTimeout(recPersist, 1000)
        }

        function recPersist() {
            if (recPersistTimer != null) {
                clearTimeout(recPersistTimer)
                recPersistTimer = null
            }
            try { localStorage.setItem(REC_LOG_KEY, JSON.stringify(recLines)) } catch {}
        }
        window.addEventListener('pagehide', recPersist)

        const recFraction = e => [(e.clientX - gameArea.left) / gameArea.width, (e.clientY - gameArea.top) / gameArea.height]
        const recPixel = (fx, fy) => [gameArea.width * fx * canvasScaleX, gameArea.height * fy * canvasScaleY]
        const recPoint = (fx, fy) => '(' + fx.toFixed(6) + ', ' + fy.toFixed(6) + ')'
        const recHex = c => '#' + c.map(v => v.toString(16).padStart(2, '0')).join('')

        async function recCheckScreen() {
            if (!recOn || recBusy || document.hidden) return
            recBusy = true
            try {
                const geometry = describeGameGeometry()
                if (geometry !== recLastGeometry) {
                    recLastGeometry = geometry
                    recAdd('canvas', geometry)
                }

                // every signature plus the grid, in one read
                const names = Object.keys(REC_SCREENS)
                const points = names.flatMap(name => REC_SCREENS[name]).concat(REC_GRID)
                const colors = await readColorsAtCoords(points.map(p => recPixel(p.x, p.y)))
                if (!recOn) return
                // an undrawn frame reads black, which "matches" one-pixel near-black signatures
                // (screenReorderTeams among them) - skip it rather than log a screen that never was
                if (!lastReadFromFrame) return

                let k = 0
                const results = names.map(name => {
                    let ok = 0
                    for (const p of REC_SCREENS[name]) {
                        if (colorsAreSame(colors[k++], p.color, p.threshold ?? 15)) ok++
                    }
                    return { name, ok, n: REC_SCREENS[name].length }
                })
                const grid = colors.slice(k)

                const full = results.filter(r => r.ok === r.n)
                let key, text
                if (full.length) {
                    key = full.map(r => r.name).join(', ')
                    text = 'опознан: ' + full.map(r => r.name + ' (' + r.ok + '/' + r.n + ')').join(', ')
                    recCurrentScreen = key
                } else {
                    const near = results.filter(r => r.ok > 0).sort((a, b) => b.ok / b.n - a.ok / a.n).slice(0, 3)
                    key = 'none'
                    text = 'не опознан' + (near.length ? '; ближе всего ' + near.map(r => r.name + ' ' + r.ok + '/' + r.n).join(', ') : '')
                    recCurrentScreen = 'не опознан'
                }
                if (key !== recLastScreenKey) {
                    recLastScreenKey = key
                    recAdd('screen', text)
                    for (const r of full) recScreensSeen[r.name] = (recScreensSeen[r.name] || 0) + 1
                }

                // a screen nothing matches gets a colour grid, so new screens and popups can be told apart
                if (!full.length) {
                    const changed = !recLastGrid || grid.reduce((sum, c, i) =>
                        sum + Math.abs(c[0] - recLastGrid[i][0]) + Math.abs(c[1] - recLastGrid[i][1]) + Math.abs(c[2] - recLastGrid[i][2]), 0) / grid.length > 40
                    if (changed) {
                        recLastGrid = grid
                        recAdd('grid', 'сетка ' + REC_GRID_COLS + 'x' + REC_GRID_ROWS + ' (строки сверху вниз): ' + grid.map(recHex).join(' '))
                    }
                } else {
                    recLastGrid = null
                }
            } finally {
                recBusy = false
            }
        }

        // the player's taps are trusted pointer events; the macro dispatches plain mouse events
        gameCanvas.addEventListener('pointerdown', e => {
            if (!recOn || !e.isTrusted) return
            const [fx, fy] = recFraction(e)
            recPointer = { fx, fy, at: performance.now() }
            readColorsAtCoords([recPixel(fx, fy)]).then(([color]) => {
                if (recOn) recAdd('tap', JSON.stringify({ x: Number(fx.toFixed(6)), y: Number(fy.toFixed(6)), color }) +
                    (lastReadFromFrame ? '' : ' (игра не рисовала кадр - цвет недостоверен)'))
            })
        }, true)
        window.addEventListener('pointerup', e => {
            if (!recOn || !e.isTrusted || !recPointer) return
            const [fx, fy] = recFraction(e)
            if (Math.hypot(fx - recPointer.fx, fy - recPointer.fy) > 0.02) {
                recAdd('drag', 'от ' + recPoint(recPointer.fx, recPointer.fy) + ' до ' + recPoint(fx, fy) + ', ' + Math.round(performance.now() - recPointer.at) + ' мс')
            }
            recPointer = null
        }, true)
        gameCanvas.addEventListener('mousedown', e => {
            if (!recOn || e.isTrusted) return
            const [fx, fy] = recFraction(e)
            recAdd('macro', 'клик макроса ' + recPoint(fx, fy))
        }, true)
        document.addEventListener('visibilitychange', () => {
            if (recOn) recAdd('tab', document.hidden ? 'вкладка скрыта' : 'вкладка снова видна')
        })

        function recDevice() {
            const ua = navigator.userAgent
            const os = (ua.match(/Android [\d.]+|iPad|iPhone|Windows NT [\d.]+|Mac OS X [\d_]+|Linux/) || ['?'])[0]
            const browser = (ua.match(/Edg\/[\d.]+|Chrome\/[\d.]+|Firefox\/[\d.]+|Version\/[\d.]+ Safari/) || ['?'])[0]
            return os + ', ' + browser + ', dpr ' + devicePixelRatio
        }

        function recStart(resumed = false) {
            if (recOn) return
            recOn = true
            recStartedAt = Date.now()
            recLastScreenKey = null
            recLastGrid = null
            recLastGeometry = ''
            localStorage.setItem(REC_ON_KEY, 'true')
            recAdd('start', (resumed ? 'запись продолжена после перезагрузки страницы' : 'запись начата') +
                '; версия ' + SCRIPT_VERSION + '; ' + recDevice())
            recTimer = setInterval(recCheckScreen, REC_SCREEN_EVERY_MS)
            recCheckScreen()
        }

        function recStop() {
            if (!recOn) return
            recOn = false
            clearInterval(recTimer)
            recTimer = null
            localStorage.setItem(REC_ON_KEY, 'false')
            recAdd('stop', 'запись остановлена')
            recPersist()
        }

        function recMark(text) {
            if (text) recAdd('mark', text)
        }

        function recClear() {
            recLines = []
            recPersist()
        }

        function recFormat() {
            const seen = Object.entries(recScreensSeen).map(([name, n]) => name + ' x' + n).join(', ') || 'нет'
            return '=== запись HWA, версия ' + SCRIPT_VERSION + ' ===\n' + recDevice() + '\n' + describeGameGeometry() +
                '\nопознанные экраны с последней загрузки страницы: ' + seen + '\n\n' + recLines.join('\n')
        }

        let wakeLock = null
        async function enableWakeLock() {
            try {
                wakeLock = await navigator.wakeLock.request('screen')
                console.log('Wake Lock enabled')
                wakeLock.addEventListener('release', () => {
                    console.log('Wake Lock released')
                })
            } catch (err) {
                // refused whenever the page is not visible - expected, not a fault
                addError('Wake Lock недоступен: ' + (err && err.message ? err.message : err))
            }
        }

        function getColorCategory(pixel) {
            const [r, g, b, a] = pixel
            if (r > 195 && r < 240 && g > 200 && b < 100) {
                return 'mixed' // gray
            }
            if (r >= g && r >= b) {
                return 'fire' // red
            }
            if (g >= r && g >= b) {
                return 'earth' // green
            }
            return 'water' // blue
        }

        async function screenMatchRatio(pixels, threshold = COLORS_MATCH_THRESHOLD) {
            const actual = await readColorsAtCoords(
                pixels.map(p => [gameArea.width * p.x * canvasScaleX, gameArea.height * p.y * canvasScaleY])
            )
            return pixels.filter((p, i) => colorsAreSame(actual[i], p.color, p.threshold ?? threshold)).length / pixels.length
        }

        async function screenMatches(pixels, threshold = COLORS_MATCH_THRESHOLD) {
            const actual = await readColorsAtCoords(
                pixels.map(p => [gameArea.width * p.x * canvasScaleX, gameArea.height * p.y * canvasScaleY])
            )
            return pixels.every((p, i) => colorsAreSame(actual[i], p.color, p.threshold ?? threshold))
        }

        // Offers and event popups land on the home screen at unpredictable moments after a reload,
        // sometimes a second or two after it has finished loading. The old sequence looked for one
        // exactly twice and moved on, so a popup arriving a moment later was never closed - and then
        // the wait for the home screen timed out into a reload, over and over.
        // Watch for a while instead, and close whatever shows up.
        const HOME_POPUP_WATCH_MS = 25000
        const HOME_POPUP_CLICK_EVERY_MS = 2000
        // stacked popups need one click each; past that something else is wrong
        const MAX_DUNGEON_POPUP_CLICKS = 3
        // The close button sits in the same corner on every popup; only what shows through it
        // differs by skin (measured gold on one, green on another, same coordinates). So do not
        // look at the colour at all - while the home screen is not up, just click the corner.
        const POPUP_CLOSE_POINT = {x: 0.971527, y: 0.050058}
        // Except the reward window: it has no close corner at all, only its "Получить" button, so
        // corner clicks left it up for good and the macro stalled on it. Measured on 1879x859.
        const REWARD_BUTTON_POINT = {x: 0.501064, y: 0.721188}

        async function claimRewardPopup(macro) {
            if (!await screenMatches(popupReward)) return false
            diagLog('popup', 'окно с наградой, жмём «Получить»')
            await runActions(
                [{
                    x: REWARD_BUTTON_POINT.x, y: REWARD_BUTTON_POINT.y,
                    actionType: actionClick, title: 'Claiming reward',
                    delay: 1500, skipLog: true
                }],
                macro, 0
            )
            return true
        }

        async function closeHomePopups(macro) {
            const started = Date.now()
            let clicks = 0

            while (Date.now() - started < HOME_POPUP_WATCH_MS && isRunningMacro == macro) {
                if (await screenMatches(screenHome, 20)) {
                    if (clicks > 0) diagLog('popup', 'домашний экран свободен, кликов по крестику: ' + clicks)
                    return true
                }

                if (await claimRewardPopup(macro)) continue

                clicks++
                if (clicks === 1) diagLog('popup', 'домашний экран закрыт попапом, кликаем по крестику')
                await runActions(
                    [{
                        x: POPUP_CLOSE_POINT.x, y: POPUP_CLOSE_POINT.y,
                        actionType: actionClick, title: 'Closing popup',
                        delay: HOME_POPUP_CLICK_EVERY_MS, skipLog: true
                    }],
                    macro, 0
                )
            }

            // a stopped macro ends the loop early - not worth reporting as a screen that never came
            if (isRunningMacro == macro) {
                diagLog('popup', 'домашний экран так и не появился за ' + Math.round(HOME_POPUP_WATCH_MS / 1000) + ' с, кликов: ' + clicks)
            }
            return false
        }

        // actionJumpIfScreen stays silent when a screen does not match, so when nothing matches at
        // all the log shows a bare "Checking if we're on ..." loop and nothing to work from. This
        // says what each pixel actually was, how far off it is and which one failed.
        async function describeScreen(pixels, threshold = COLORS_MATCH_THRESHOLD) {
            const actual = await readColorsAtCoords(
                pixels.map(p => [gameArea.width * p.x * canvasScaleX, gameArea.height * p.y * canvasScaleY])
            )
            let matched = 0
            const parts = pixels.map((p, i) => {
                const got = actual[i] || []
                const limit = p.threshold ?? threshold
                const delta = Math.max(...p.color.map((c, k) => Math.abs(c - (got[k] ?? 0))))
                if (delta <= limit) matched++
                return '(' + p.x.toFixed(3) + ',' + p.y.toFixed(3) + ') ждали [' + p.color + '] видим [' + got + '] d' + delta + '/' + limit + (delta <= limit ? '' : ' X')
            })
            return matched + '/' + pixels.length + ' совпало: ' + parts.join('; ')
        }

        // Each titan's frame holds two thin strips: green health on top, yellow battle experience right
        // under it. A single calibrated point missed the green strip on a tablet, so titans at full
        // health read as dead and the macro stopped. Look at a patch around the point instead - fine
        // vertical steps so a strip a couple of pixels tall cannot slip between them, and a little to
        // the right but never to the left. The strip fills left to right, so green right of the
        // threshold point still means "filled at least that far": the check gets no looser, while a
        // point to the left would let a titan below the threshold through.
        const HP_PATCH_DY = [0, -0.002, 0.002, -0.004, 0.004, -0.006, 0.006, -0.008, 0.008, -0.010, 0.010]
        const HP_PATCH = [0, 0.004].flatMap(dx => HP_PATCH_DY.map(dy => [dx, dy]))

        // filled = the calibrated green, or any clearly green pixel: another GPU or colour profile shifts
        // the shade. The yellow experience strip below never passes - its green channel is no higher
        // than its red - and nothing else around the frame is green.
        function isHpBarFilled(c, expected, threshold) {
            return colorsAreSame(c, expected, threshold) || (c[1] >= 120 && c[1] - c[0] >= 50 && c[1] - c[2] >= 50)
        }

        function colorsAreSame(color1, color2, threshold = COLORS_MATCH_THRESHOLD) {
            if (Math.abs(color1[0] - color2[0]) > threshold) return false
            if (Math.abs(color1[1] - color2[1]) > threshold) return false
            if (Math.abs(color1[2] - color2[2]) > threshold) return false
            return true
        }

        function setActivated(button, active, activeLabel, inactiveLabel) {
            button.textContent = active ? activeLabel : inactiveLabel
            if (active) {
                button.dataset.baseLabel = activeLabel
            } else {
                delete button.dataset.baseLabel
            }
            if (active) {
                button.style.background = 'linear-gradient(180deg, #d39a45 0%, #a86d1d 50%, #7b480d 100%)'
                button.style.border = '1px solid #d5a45d'
                button.style.boxShadow = '0 3px 6px rgba(0,0,0,0.65), inset 0 2px 3px rgba(255,255,255,0.45), inset 0 -4px 6px rgba(70,35,0,0.35)'
                button.style.color = '#fffdf5'
                button.style.textShadow = '0 2px 2px rgba(0,0,0,0.8)'
            } else {
                button.style.background = 'linear-gradient(180deg, #65d51a 0%, #3cab08 50%, #247d00 100%)'
                button.style.border = '1px solid #c9974b'
                button.style.boxShadow = '0 3px 6px rgba(0,0,0,0.65), inset 0 2px 3px rgba(255,255,255,0.45), inset 0 -4px 6px rgba(0,60,0,0.3)'
                button.style.color = '#fffdf5'
                button.style.textShadow = '0 2px 2px rgba(0,0,0,0.8)'
            }
        }

        const FRONTIER_ATTEMPTS_STORAGE_KEY = 'frontierAttempts'
        const FRONTIER_TEAMS_STORAGE_KEY = 'frontierTeams'
        const FRONTIER_GROUPS_STORAGE_KEY = 'frontierGroups'

        function parseFrontierGroups(text) {
            if (text === null) return null
            const groups = text.split(',').map(s => s.trim()).filter(s => s.length > 0)
            if (groups.length === 0) {
                return null
            }
            const pairs = []
            for (const group of groups) {
                const match = group.match(/^(\d+)(?:-(\d+))?$/)
                if (!match) {
                    return null
                }
                const start = parseInt(match[1], 10)
                const end = match[2] !== undefined ? parseInt(match[2], 10) : start
                if (end < start) {
                    return null
                }
                pairs.push([start, end])
            }
            return pairs
        }

        function initUI() {
            const greenButtonStyle = {
                background: 'linear-gradient(180deg, #65d51a 0%, #3cab08 50%, #247d00 100%)',
                color: '#fffdf5',
                border: '1px solid #c9974b',
                borderRadius: '8px',
                padding: '4px 12px',
                minHeight: '32px',
                fontWeight: 'normal',
                fontSize: '14px',
                cursor: 'pointer',
                textShadow: '0 2px 2px rgba(0,0,0,0.8)',
                boxShadow: 'inset 0 2px 3px rgba(255,255,255,0.45), inset 0 -4px 6px rgba(0,60,0,0.3)',
                transition: 'all 0.15s ease'
            }


            const blueButtonStyle = {
                background: 'linear-gradient(180deg, rgb(48,141,219) 0%, rgb(12,103,182) 55%, rgb(4, 69, 125) 100%)',
                color: '#fff6d6',
                border: '1px solid #b18f45',
                borderRadius: '8px',
                padding: '4px 12px',
                minHeight: '32px',
                fontWeight: 'normal',
                fontSize: '14px',
                cursor: 'pointer',
                textShadow: '0 1px 2px rgba(0,0,0,0.7)',
                boxShadow: 'inset 0 2px 3px rgba(255,255,255,0.45), inset 0 -4px 6px rgba(0,60,0,0.3)',
                transition: '0.15s ease'
            }


            const inputStyle = {
                borderRadius: '6px',
                border: '2px solid transparent',
                background: 'linear-gradient(#2d3543, #2d3543) padding-box, linear-gradient(to right, rgb(42,29,15), rgb(212,161,110), rgb(42,29,15)) border-box',
                color: '#eef7ff',
                padding: '4px 6px',
                transition: 'background-color 0.2s ease, border-color 0.2s ease'
            }

            const frontierFieldStyle = {
                width: '100%',
                boxSizing: 'border-box',
                borderRadius: '6px',
                border: '2px solid transparent',
                background: 'linear-gradient(#2d3543, #2d3543) padding-box, linear-gradient(to right, rgb(42,29,15), rgb(212,161,110), rgb(42,29,15)) border-box',
                color: '#eef7ff',
                padding: '4px 6px',
                transition: 'background-color 0.2s ease, border-color 0.2s ease'
            }

            /*
            textInput.style.border = '2px solid transparent';
            textInput.style.borderRadius = '8px';
            textInput.style.background = 'linear-gradient(#fff, #fff) padding-box, linear-gradient(to right, rgb(42,29,15), rgb(212,161,110), rgb(42,29,15)) border-box';
            */
            const hpLimit = Number(localStorage.getItem("stopHPLimit") || 0)

            const selectStyle = (el) => {
                el.style.background = 'linear-gradient(180deg, #31486d 0%, #1a2740 100%)'
                el.style.color = '#eef7ff'
                el.style.border = '1px solid #5ea8ff'
                el.style.borderRadius = '6px'
                el.style.padding = '2px 6px'
                el.style.outline = 'none'
                el.style.cursor = 'pointer'
                el.style.boxShadow = '0 0 6px rgba(80,160,255,0.25)'
            }

            // ============================================================
            // TOOLBAR (the outer bar: container + Run Macro / Debug buttons)
            // ============================================================
            function buildToolbar() {
                const container = document.createElement('span')
                container.style.display = 'flex'
                container.style.alignItems = 'center'
                container.style.justifyContent = 'center'
                container.style.gap = '20px'
                container.style.padding = '10px 50px'
                //container.style.border = '1px solid rgba(120,180,255,0.35)'
                //container.style.borderRadius = '10px'
                //container.style.background = 'linear-gradient(180deg, rgba(20,30,55,0.92) 0%, rgba(8,12,25,0.92) 100%)'
                container.style.background = 'linear-gradient(90deg, transparent 0%, rgba(20, 30, 55, 0.92) 5%, rgba(20, 30, 55, 0.92) 95%, transparent 100%)'
                //container.style.boxShadow = '0 0 12px rgba(0,140,255,0.18)'
                container.style.color = '#d9ecff'
                container.style.fontSize = '16px'
                container.style.fontFamily = 'Trebuchet MS, Verdana, sans-serif'
                container.style.backdropFilter = 'blur(2px)'
                container.style.flex = '1 1 auto'
                container.style.minWidth = '0'
                container.style.overflow = 'hidden'

                // ---------- latest log line ----------
                const latestLogEl = document.createElement('div')
                latestLogEl.id = 'latestLogEl'
                Object.assign(latestLogEl.style, {
                    flex: '1 1 auto',
                    minWidth: '0',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                    fontSize: '12px',
                    color: '#bcd6f5',
                    cursor: 'pointer',
                    padding: '4px 8px'
                })
                let latestMsg = null
                if (PRESERVE_LOG) {
                    try {
                        const savedLogs = JSON.parse(localStorage.getItem(PERSISTED_LOGS_KEY))
                        if (Array.isArray(savedLogs) && savedLogs.length > 0) {
                            latestMsg = savedLogs[savedLogs.length - 1].replace(/^\[\d{2}:\d{2}:\d{2}\] /, '')
                        }
                    } catch {}
                }
                setLatestLogText(latestLogEl, latestMsg)

                // =========== DAILY ===========

                const dailyButton = document.createElement('button')
                dailyButton.id = 'dailyButton'
                dailyButton.textContent = BUTTON_TEXT_RUN_CUSTOM

                Object.assign(dailyButton.style, greenButtonStyle, {
                    minWidth: '160px'
                })

                dailyButton.onmouseenter = () => {
                    dailyButton.style.filter = 'brightness(1.12)'
                }

                dailyButton.onmouseleave = () => {
                    dailyButton.style.filter = 'brightness(1)'
                }

                dailyButtonEl = dailyButton

                //startMacroSession(true)

                return { container, dailyButton, latestLogEl }
            }

            // ============================================================
            // DAILY POPUP (menu + content shell, and its panels)
            // ============================================================
            function buildDailyPopup(dailyButton) {
                // ---------- popup ----------

                const dailyPopup = document.createElement('div')
                dailyPopup.id = 'dailyPopup'
                Object.assign(dailyPopup.style, {
                    position: 'fixed',
                    display: 'none',
                    zIndex: '9999999',
                    minWidth: '600px',
                    padding: '0',
                    overflow: 'hidden',
                    border: '1px solid rgb(212,161,110)',
                    borderRadius: '10px',
                    background: 'rgb(14,20,35)',
                    boxShadow: '0 0 18px rgba(0,140,255,0.3)',
                    color: '#d9ecff',
                    fontSize: '14px',
                    fontFamily: 'Trebuchet MS, Verdana, sans-serif',
                    backdropFilter: 'blur(4px)'
                })

                // ---------- section menu (left) + content (right) ----------
                const dailyPopupBody = document.createElement('div')
                Object.assign(dailyPopupBody.style, {
                    display: 'flex',
                    alignItems: 'stretch',
                    gap: '0',
                    maxHeight: '800px',
                    overflowY: 'auto',
                    background: 'linear-gradient(to bottom,rgb(14,20,35),rgb(45, 53, 67),rgb(14,20,35))'
                })
                dailyPopup.appendChild(dailyPopupBody)

                const dailyPopupMenu = document.createElement('div')
                Object.assign(dailyPopupMenu.style, {
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '0',
                    flex: '0 0 auto',
                    background: 'rgb(13,19,32)'
                })
                dailyPopupBody.appendChild(dailyPopupMenu)

                const dailyPopupMenuSplitter = document.createElement('div')
                Object.assign(dailyPopupMenuSplitter.style, {
                    width: '1px',
                    background: 'linear-gradient(to bottom, transparent, rgb(212,161,110), transparent)'
                })
                dailyPopupBody.appendChild(dailyPopupMenuSplitter)

                const dailyPopupContent = document.createElement('div')
                Object.assign(dailyPopupContent.style, {
                    flex: '1',
                    minWidth: '320px',
                    padding: '12px'
                })
                dailyPopupBody.appendChild(dailyPopupContent)

                const dailyPopupSections = []
                const ACTIVE_MENU_ITEM_TEXT_COLOR = '#fffdf5'
                const INACTIVE_MENU_ITEM_TEXT_COLOR = 'rgb(239,204,148)'

                function activateDailyPopupSection(section) {
                    dailyPopupSections.forEach(s => {
                        const active = s === section
                        s.panel.style.display = active ? 'block' : 'none'
                        s.menuItem.style.background = active
                            ? 'linear-gradient(to bottom right, transparent, rgb(50,72,120), rgb(105,103,120))'
                            : 'transparent'
                        s.menuItem.style.color = active ? ACTIVE_MENU_ITEM_TEXT_COLOR : INACTIVE_MENU_ITEM_TEXT_COLOR
                    })
                }

                function makeDailyPopupPanel(label, emoji) {
                    const panel = document.createElement('div')
                    panel.style.display = 'none'
                    dailyPopupContent.appendChild(panel)

                    if (dailyPopupSections.length > 0) {
                        const splitter = document.createElement('div')
                        Object.assign(splitter.style, {
                            height: '1px',
                            width: '100%',
                            background: 'linear-gradient(to right, transparent, rgb(212,161,110), transparent)'
                        })
                        dailyPopupMenu.appendChild(splitter)
                    }

                    const menuItem = document.createElement('div')
                    Object.assign(menuItem.style, {
                        width: '120px',
                        height: '60px',
                        boxSizing: 'border-box',
                        display: 'flex',
                        flexDirection: 'column',
                        alignItems: 'center',
                        justifyContent: 'center',
                        textAlign: 'center',
                        padding: '4px',
                        border: 'none',
                        background: 'transparent',
                        color: INACTIVE_MENU_ITEM_TEXT_COLOR,
                        fontSize: '13px',
                        fontWeight: 'bold',
                        cursor: 'pointer',
                        transition: '0.15s ease',
                        userSelect: 'none'
                    })

                    const menuItemEmoji = document.createElement('div')
                    menuItemEmoji.textContent = emoji
                    Object.assign(menuItemEmoji.style, {
                        fontSize: '28px',
                        lineHeight: '1'
                    })
                    menuItem.appendChild(menuItemEmoji)

                    const menuItemLabel = document.createElement('div')
                    menuItemLabel.textContent = label
                    menuItem.appendChild(menuItemLabel)

                    dailyPopupMenu.appendChild(menuItem)

                    const section = { panel, menuItem }
                    menuItem.addEventListener('click', (e) => {
                        e.stopPropagation()
                        activateDailyPopupSection(section)
                    })
                    dailyPopupSections.push(section)
                    return panel
                }

                // =========== DUNGEON ===========
                function buildDungeonPanel() {
                    const select = document.createElement('select')
                    select.id = 'stopHPLimit'
                    selectStyle(select)

                    const option1 = document.createElement('option')
                    option1.value = '0'
                    option1.textContent = 'Titan dies'
                    option1.selected = hpLimit == 0
                    const option2 = document.createElement('option')
                    option2.value = '30'
                    option2.selected = hpLimit == 30
                    option2.textContent = 'HP < 30%'
                    const option3 = document.createElement('option')
                    option3.value = '50'
                    option3.selected = hpLimit == 50
                    option3.textContent = 'HP < 50%'
                    const option4 = document.createElement('option')
                    option4.value = '100'
                    option4.selected = hpLimit == 100
                    option4.textContent = 'Never'
                    select.append(option1, option2, option3, option4)

                    const dungeonButton = document.createElement('button')
                    dungeonButton.id = 'dungeonMacroButton'
                    dungeonButton.textContent = BUTTON_TEXT_RUN_DUNGEON
                    Object.assign(dungeonButton.style, greenButtonStyle)

                    dungeonButton.onmouseenter = () => {
                        dungeonButton.style.filter = 'brightness(1.12)'
                    }
                    dungeonButton.onmouseleave = () => {
                        dungeonButton.style.filter = 'brightness(1)'
                    }
                    dungeonButton.addEventListener('click', () => {
                        dailyPopup.style.display = 'none'
                        runDungeonMacro()
                    })

                    // ---------- container ----------
                    const elements = document.createElement('div')
                    elements.id = 'elementsPriorityToolbar'
                    Object.assign(elements.style, {
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        flexWrap: 'wrap',
                        gap: '12px',
                        userSelect: 'none',
                        zIndex: '999999'
                    })

                    // ---------- render ----------
                    function render() {
                        elements.innerHTML = ''
                        elementsOrder.forEach((item, index) => {
                            const el = document.createElement('div')
                            el.draggable = true
                            el.dataset.index = index
                            el.dataset.id = item.id
                            el.textContent = item.label
                            el.title = item.id
                            Object.assign(el.style, {
                                width: '52px',
                                height: '52px',
                                borderRadius: '50%',
                                cursor: 'grab',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                fontFamily: 'sans-serif',
                                fontSize: '24px',
                                fontWeight: 'normal',
                                background: item.background,
                                color: item.textColor || 'white',
                                border: `4px solid ${item.bColor}`,
                                boxSizing: 'border-box',
                                transition: 'transform 120ms ease, opacity 120ms ease, box-shadow 120ms ease'
                            })
                            el.addEventListener('dragstart', onDragStart)
                            el.addEventListener('dragover', onDragOver)
                            el.addEventListener('drop', onDrop)
                            el.addEventListener('dragend', onDragEnd)
                            elements.appendChild(el)
                        })
                    }

                    // ---------- drag ----------
                    let dragIndex = null
                    function onDragStart(e) {
                        dragIndex = Number(e.target.dataset.index)
                        e.target.style.opacity = '0.5'
                        e.target.style.transform = 'scale(1.15)'
                    }
                    function onDragOver(e) {
                        e.preventDefault()
                    }
                    function onDrop(e) {
                        e.preventDefault()
                        const dropIndex = Number(e.target.dataset.index)
                        if (
                            dragIndex === null ||
                            dragIndex === dropIndex
                        ) {
                            return
                        }
                        const moved = elementsOrder.splice(dragIndex, 1)[0]
                        elementsOrder.splice(dropIndex, 0, moved)
                        saveOrder()
                        render()
                    }

                    function onDragEnd(e) {
                        e.target.style.opacity = '1'
                        e.target.style.transform = 'scale(1)'
                    }

                    // ---------- glow animation ----------
                    let animationFrame = null
                    let glowPhase = 0
                    function animateGlow() {
                        glowPhase += 0.08
                        const intensity =
                              0.5 + (Math.sin(glowPhase) + 1) / 2
                        document
                            .querySelectorAll('.element-circle-active')
                            .forEach(el => {
                            el.style.transform =
                                `scale(${1 + intensity * 0.12})`
                            el.style.boxShadow =
                                `0 0 ${8 + intensity * 10}px white`
                        })
                        animationFrame = requestAnimationFrame(animateGlow)
                    }
                    animateGlow()
                    // ---------- public API ----------
                    window.setActiveElements = function(ids) {
                        document
                            .querySelectorAll('#elementsPriorityToolbar > div')
                            .forEach(el => {
                            if (ids.includes(el.dataset.id)) {
                                if (el.dataset.id == ids[0]) {
                                    el.classList.add('element-circle-active')
                                } else {
                                    el.classList.remove('element-circle-active')
                                    el.style.transform = `scale(1.05)`
                                    el.style.boxShadow = `0 0 8px white`
                                }
                            } else {
                                el.classList.remove('element-circle-active')
                                el.style.boxShadow = 'none'
                                el.style.transform = 'scale(1)'
                            }
                        })
                    }

                    render()

                    const dungeonPanel = makeDailyPopupPanel('Dungeon', '⛏️')
                    const dungeonSectionTitle = document.createElement('div')
                    dungeonSectionTitle.textContent = 'Dungeon'
                    Object.assign(dungeonSectionTitle.style, {
                        fontWeight: 'bold',
                        marginBottom: '8px',
                        color: '#eef7ff',
                        textAlign: 'center'
                    })
                    dungeonPanel.appendChild(dungeonSectionTitle)

                    function makeDungeonSettingRow(labelText, control) {
                        const row = document.createElement('div')
                        Object.assign(row.style, {
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            gap: '8px',
                            marginBottom: '8px'
                        })
                        const label = document.createElement('span')
                        label.textContent = labelText
                        Object.assign(label.style, {
                            color: '#bcd6f5',
                            fontSize: '12px'
                        })
                        row.appendChild(label)
                        row.appendChild(control)
                        return row
                    }

                    const roomPriorityBlock = document.createElement('div')
                    Object.assign(roomPriorityBlock.style, {
                        marginBottom: '8px'
                    })
                    const roomPriorityLabel = document.createElement('div')
                    roomPriorityLabel.textContent = 'Room priority:'
                    Object.assign(roomPriorityLabel.style, {
                        color: '#bcd6f5',
                        fontSize: '12px',
                        marginBottom: '8px',
                        textAlign: 'center'
                    })
                    roomPriorityBlock.appendChild(roomPriorityLabel)
                    roomPriorityBlock.appendChild(elements)
                    dungeonPanel.appendChild(roomPriorityBlock)

                    const stopRow = makeDungeonSettingRow('Stop macro if:', select)
                    stopRow.style.marginTop = '16px'
                    stopRow.style.marginBottom = '16px'
                    dungeonPanel.appendChild(stopRow)

                    Object.assign(dungeonButton.style, {
                        width: 'fit-content',
                        display: 'block',
                        marginTop: '2px',
                        marginLeft: 'auto',
                        marginRight: 'auto'
                    })
                    dungeonPanel.appendChild(dungeonButton)
                }

                // =========== DAILY ===========
                function buildDailyTasksPanel() {
                    const dailyPanel = makeDailyPopupPanel('Daily tasks', '📅')
                    const dailyTitle = document.createElement('div')
                    dailyTitle.textContent = 'Daily tasks'
                    Object.assign(dailyTitle.style, {
                        fontWeight: 'bold',
                        marginBottom: '8px',
                        color: '#eef7ff',
                        textAlign: 'center'
                    })
                    dailyPanel.appendChild(dailyTitle)
                    const dailyTasks = [
                        'heroic_chest',
                        'tower',
                        'expeditions',
                        'hydra',
                        'camps',
                        'dungeon'
                    ]
                    const DAILY_TASKS_STORAGE_KEY = 'dailyTasksParams'
                    function loadDailyTasksParams() {
                        try {
                            const saved = JSON.parse(localStorage.getItem(DAILY_TASKS_STORAGE_KEY))
                            if (saved && typeof saved === 'object') {
                                return saved
                            }
                        } catch {}
                        return {}
                    }
                    function saveDailyTasksParams(params) {
                        localStorage.setItem(DAILY_TASKS_STORAGE_KEY, JSON.stringify(params))
                    }

                    const savedDailyParams = loadDailyTasksParams()
                    const dailyCheckboxes = {}
                    dailyTasks.forEach(task => {
                        const label = document.createElement('label')
                        Object.assign(label.style, {
                            display: 'flex',
                            alignItems: 'center',
                            gap: '8px',
                            padding: '4px 2px',
                            cursor: 'pointer',
                            userSelect: 'none'
                        })
                        const checkbox = document.createElement('input')
                        checkbox.type = 'checkbox'
                        checkbox.checked = savedDailyParams[task] !== undefined ? savedDailyParams[task] : true
                        dailyCheckboxes[task] = checkbox
                        label.appendChild(checkbox)
                        label.appendChild(document.createTextNode(task))
                        dailyPanel.appendChild(label)
                    })
                    const dailyStartButton = document.createElement('button')
                    dailyStartButton.textContent = 'Start daily tasks'
                    Object.assign(dailyStartButton.style, greenButtonStyle, {
                        width: 'fit-content',
                        display: 'block',
                        marginTop: '10px',
                        marginLeft: 'auto',
                        marginRight: 'auto'
                    })

                    dailyStartButton.onmouseenter = () => {
                        dailyStartButton.style.filter = 'brightness(1.12)'
                    }

                    dailyStartButton.onmouseleave = () => {
                        dailyStartButton.style.filter = 'brightness(1)'
                    }

                    dailyStartButton.addEventListener('click', async () => {
                        const params = {}
                        dailyTasks.forEach(task => {
                            params[task] = dailyCheckboxes[task].checked
                        })
                        saveDailyTasksParams(params)
                        dailyPopup.style.display = 'none'
                        await runDailyTasks(params)
                    })
                    dailyPanel.appendChild(dailyStartButton)
                }

                // =========== REPEAT CLICKS ===========
                function buildRepeatClickPanel() {
                    const repeatClickPanel = makeDailyPopupPanel('Repeat clicks', '🔁')
                    const repeatClickTitle = document.createElement('div')
                    repeatClickTitle.textContent = 'Repeat clicks'
                    Object.assign(repeatClickTitle.style, {
                        fontWeight: 'bold',
                        marginBottom: '8px',
                        color: '#eef7ff',
                        textAlign: 'center'
                    })
                    repeatClickPanel.appendChild(repeatClickTitle)

                    const repeatClickColumn = document.createElement('div')
                    Object.assign(repeatClickColumn.style, {
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '8px'
                    })

                    const repeatClickButton = document.createElement('button')
                    repeatClickButton.id = 'repeatClickButton'
                    repeatClickButton.textContent = BUTTON_TEXT_RUN_REPEAT_CLICK
                    Object.assign(repeatClickButton.style, greenButtonStyle, {
                        width: 'fit-content',
                        display: 'block',
                        marginLeft: 'auto',
                        marginRight: 'auto'
                    })
                    repeatClickButton.onmouseenter = () => {
                        repeatClickButton.style.filter = 'brightness(1.12)'
                    }
                    repeatClickButton.onmouseleave = () => {
                        repeatClickButton.style.filter = 'brightness(1)'
                    }

                    function makeRepeatClickInput(labelText, title, defaultValue, storageKey) {
                        const wrapper = document.createElement('label')
                        Object.assign(wrapper.style, {
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            gap: '4px',
                            color: '#bcd6f5',
                            fontSize: '12px'
                        })

                        const label = document.createElement('span')
                        label.textContent = labelText
                        wrapper.appendChild(label)

                        const input = document.createElement('input')
                        input.type = 'text'
                        input.title = title
                        input.value = Number(localStorage.getItem(storageKey) || defaultValue)
                        Object.assign(input.style, inputStyle)
                        input.style.textAlign = 'center'
                        input.style.width = '56px'
                        wrapper.appendChild(input)

                        return { wrapper, input }
                    }

                    const repeatClickCount = makeRepeatClickInput('Repeats:', 'Number of times to repeat the recorded sequence', 1000, 'repeatClickCount')
                    const repeatClickDelay = makeRepeatClickInput('Delay:', 'Delay between repeats (ms)', 300, 'repeatClickDelay')
                    const repeatClickCountInput = repeatClickCount.input
                    const repeatClickDelayInput = repeatClickDelay.input

                    repeatClickColumn.appendChild(repeatClickCount.wrapper)
                    repeatClickColumn.appendChild(repeatClickDelay.wrapper)
                    repeatClickColumn.appendChild(repeatClickButton)
                    repeatClickPanel.appendChild(repeatClickColumn)

                    const repeatClickHint = document.createElement('div')
                    repeatClickHint.innerHTML = 'Click "Start recording", then make the clicks in the game you want repeated.<br>Click "Stop recording" when done — the whole sequence replays N times,<br>with a D ms delay between repeats<br><i>ps: delays between the recorded clicks themselves are captured automatically</i>.'
                    Object.assign(repeatClickHint.style, {
                        marginTop: '6px',
                        color: '#8fa8c4',
                        fontSize: '11px',
                        lineHeight: '1.4'
                    })
                    repeatClickPanel.appendChild(repeatClickHint)

                    // ---------- stop recording button (shown under the Run... button while recording) ----------
                    const stopRecordingButton = document.createElement('button')
                    stopRecordingButton.id = 'stopRecordingButton'
                    stopRecordingButton.textContent = BUTTON_TEXT_STOP_RECORDING
                    Object.assign(stopRecordingButton.style, {
                        position: 'fixed',
                        display: 'none',
                        zIndex: '9999999',
                        background: 'linear-gradient(180deg, #ff8a7a 0%, #b3261e 55%, #5e0d0d 100%)',
                        color: '#fff0f0',
                        border: '1px solid #ffb0a8',
                        borderRadius: '8px',
                        padding: '4px 12px',
                        fontWeight: 'bold',
                        cursor: 'pointer',
                        textShadow: '0 1px 3px rgba(0,0,0,0.8)',
                        boxShadow: '0 0 12px rgba(255,70,70,0.45), inset 0 1px 0 rgba(255,255,255,0.18)',
                        transition: '0.15s ease'
                    })
                    stopRecordingButton.onmouseenter = () => {
                        stopRecordingButton.style.filter = 'brightness(1.12)'
                    }
                    stopRecordingButton.onmouseleave = () => {
                        stopRecordingButton.style.filter = 'brightness(1)'
                    }
                    document.body.appendChild(stopRecordingButton)

                    function showStopRecordingButton() {
                        const rect = dailyButton.getBoundingClientRect()
                        stopRecordingButton.style.left = `${rect.left}px`
                        stopRecordingButton.style.top = `${rect.bottom + 6}px`
                        stopRecordingButton.style.display = 'block'
                    }

                    function hideStopRecordingButton() {
                        stopRecordingButton.style.display = 'none'
                    }

                    function startRecordingClicks(repeats, delay) {
                        recordedClicks = []
                        recordingConfig = { repeats, delay }
                        isRecordingClicks = true
                        if (!DEBUG_CLICKS) {
                            gameCanvas.addEventListener('click', logMouse)
                        }
                        showStopRecordingButton()
                    }

                    function stopRecordingClicks() {
                        isRecordingClicks = false
                        if (!DEBUG_CLICKS) {
                            gameCanvas.removeEventListener('click', logMouse)
                        }
                        hideStopRecordingButton()
                    }

                    repeatClickButton.addEventListener('click', (e) => {
                        e.stopPropagation()

                        if (isRunningMacro == MACRO_REPEAT_CLICK) {
                            isRunningMacro = null
                            releaseWakeLock()
                            setActivated(repeatClickButton, false, BUTTON_TEXT_STOP_REPEAT_CLICK, BUTTON_TEXT_RUN_REPEAT_CLICK)
                            setActivated(dailyButton, false, BUTTON_TEXT_STOP_CUSTOM, BUTTON_TEXT_RUN_CUSTOM)
                            return
                        }

                        if (isRecordingClicks) {
                            stopRecordingClicks()
                            setActivated(repeatClickButton, false, BUTTON_TEXT_ARMED_REPEAT_CLICK, BUTTON_TEXT_RUN_REPEAT_CLICK)
                            setActivated(dailyButton, false, BUTTON_TEXT_STOP_CUSTOM, BUTTON_TEXT_RUN_CUSTOM)
                            return
                        }

                        const repeats = parseInt(repeatClickCountInput.value, 10) || 1000
                        const delay = parseInt(repeatClickDelayInput.value, 10) || 300
                        localStorage.setItem('repeatClickCount', repeats)
                        localStorage.setItem('repeatClickDelay', delay)

                        setActivated(repeatClickButton, true, BUTTON_TEXT_ARMED_REPEAT_CLICK, BUTTON_TEXT_RUN_REPEAT_CLICK)
                        setActivated(dailyButton, true, BUTTON_TEXT_STOP_CUSTOM, BUTTON_TEXT_RUN_CUSTOM)
                        dailyPopup.style.display = 'none'
                        startRecordingClicks(repeats, delay)
                    })

                    stopRecordingButton.addEventListener('click', (e) => {
                        e.stopPropagation()
                        stopRecordingClicks()

                        if (recordedClicks.length > 0) {
                            runRepeatClickMacro([...recordedClicks], recordingConfig.repeats, recordingConfig.delay)
                        } else {
                            setActivated(repeatClickButton, false, BUTTON_TEXT_ARMED_REPEAT_CLICK, BUTTON_TEXT_RUN_REPEAT_CLICK)
                            setActivated(dailyButton, false, BUTTON_TEXT_STOP_CUSTOM, BUTTON_TEXT_RUN_CUSTOM)
                        }
                    })

                    return { repeatClickButton, stopRecordingClicks }
                }

                // =========== ETERNAL FRONTIER ===========
                function buildFrontierPanel() {
                    const frontierPanel = makeDailyPopupPanel('Eternal frontier', '⚔️')
                    const frontierTitle = document.createElement('div')
                    frontierTitle.textContent = 'Eternal frontier'
                    Object.assign(frontierTitle.style, {
                        fontWeight: 'bold',
                        marginBottom: '8px',
                        color: '#eef7ff',
                        textAlign: 'center'
                    })
                    frontierPanel.appendChild(frontierTitle)

                    function makeFrontierFieldWrapper() {
                        const wrapper = document.createElement('div')
                        Object.assign(wrapper.style, {
                            marginBottom: '8px'
                        })
                        return wrapper
                    }

                    function makeFrontierLabel(text, hint) {
                        const label = document.createElement('div')
                        label.textContent = text
                        if (hint) {
                            label.title = hint
                        }
                        Object.assign(label.style, {
                            color: '#bcd6f5',
                            fontSize: '12px',
                            marginBottom: '2px'
                        })
                        return label
                    }

                    function computeFrontierGroupsFromTeams(teamsCount) {
                        return `1-${teamsCount - 2},${teamsCount - 1}-${teamsCount}`
                    }

                    function updateGroupsFromTeamsInput() {
                        const teamsCount = parseInt(frontierTeamsInput.value, 10)
                        if (Number.isInteger(teamsCount)) {
                            frontierInput.value = computeFrontierGroupsFromTeams(teamsCount)
                        }
                    }

                    // ---------- attempts ----------
                    const frontierAttemptsHint = 'Number of attempts before shuffling'
                    const frontierAttemptsWrapper = makeFrontierFieldWrapper()
                    frontierAttemptsWrapper.appendChild(makeFrontierLabel('Attempts', frontierAttemptsHint))
                    const frontierAttemptsInput = document.createElement('input')
                    frontierAttemptsInput.type = 'number'
                    frontierAttemptsInput.min = '1'
                    frontierAttemptsInput.step = '1'
                    frontierAttemptsInput.title = frontierAttemptsHint
                    frontierAttemptsInput.value = Number(localStorage.getItem(FRONTIER_ATTEMPTS_STORAGE_KEY) || 3)
                    Object.assign(frontierAttemptsInput.style, frontierFieldStyle)
                    frontierAttemptsWrapper.appendChild(frontierAttemptsInput)
                    frontierPanel.appendChild(frontierAttemptsWrapper)

                    // ---------- teams ----------
                    const frontierTeamsHint = 'Number of your teams'
                    const frontierTeamsWrapper = makeFrontierFieldWrapper()
                    frontierTeamsWrapper.appendChild(makeFrontierLabel('Teams', frontierTeamsHint))
                    const frontierTeamsRow = document.createElement('div')
                    Object.assign(frontierTeamsRow.style, {
                        display: 'flex',
                        alignItems: 'center',
                        gap: '6px'
                    })
                    const frontierStepperButtonStyle = {
                        width: '32px',
                        height: '32px',
                        minHeight: '32px',
                        flex: '0 0 auto',
                        padding: '0',
                        borderRadius: '16px',
                        background: 'linear-gradient(to bottom, rgb(56,72,95) 0%, rgb(32,48,64) 100%)',
                        border: '2px solid rgb(212,161,110)',
                        color: 'rgb(212,161,110)',
                        fontSize: '16px',
                        fontWeight: 'bold',
                        cursor: 'pointer',
                        transition: '0.15s ease'
                    }
                    const frontierTeamsDecButton = document.createElement('button')
                    frontierTeamsDecButton.type = 'button'
                    frontierTeamsDecButton.textContent = '-'
                    Object.assign(frontierTeamsDecButton.style, frontierStepperButtonStyle)
                    const frontierTeamsInput = document.createElement('input')
                    frontierTeamsInput.type = 'number'
                    frontierTeamsInput.min = '1'
                    frontierTeamsInput.step = '1'
                    frontierTeamsInput.title = frontierTeamsHint
                    frontierTeamsInput.value = Number(localStorage.getItem(FRONTIER_TEAMS_STORAGE_KEY) || 10)
                    Object.assign(frontierTeamsInput.style, frontierFieldStyle, { textAlign: 'center' })
                    const frontierTeamsIncButton = document.createElement('button')
                    frontierTeamsIncButton.type = 'button'
                    frontierTeamsIncButton.textContent = '+'
                    Object.assign(frontierTeamsIncButton.style, frontierStepperButtonStyle)
                    frontierTeamsDecButton.addEventListener('click', (e) => {
                        e.stopPropagation()
                        const current = parseInt(frontierTeamsInput.value, 10) || 0
                        frontierTeamsInput.value = Math.max(1, current - 1)
                        updateGroupsFromTeamsInput()
                    })
                    frontierTeamsIncButton.addEventListener('click', (e) => {
                        e.stopPropagation()
                        const current = parseInt(frontierTeamsInput.value, 10) || 0
                        frontierTeamsInput.value = current + 1
                        updateGroupsFromTeamsInput()
                    })
                    frontierTeamsInput.addEventListener('input', updateGroupsFromTeamsInput)
                    frontierTeamsRow.appendChild(frontierTeamsDecButton)
                    frontierTeamsRow.appendChild(frontierTeamsInput)
                    frontierTeamsRow.appendChild(frontierTeamsIncButton)
                    frontierTeamsWrapper.appendChild(frontierTeamsRow)
                    frontierPanel.appendChild(frontierTeamsWrapper)

                    // ---------- groups ----------
                    const frontierGroupsHint = 'Shuffling groups. Teams will be shuffled only within specified range (1-4 means two teams will be shuffled within the first 4 teams)'
                    const frontierGroupsWrapper = makeFrontierFieldWrapper()
                    frontierGroupsWrapper.appendChild(makeFrontierLabel('Groups', frontierGroupsHint))
                    const frontierInput = document.createElement('input')
                    frontierInput.type = 'text'
                    frontierInput.title = frontierGroupsHint
                    frontierInput.placeholder = 'e.g. 1-4,5-7,8-9'
                    const storedFrontierGroups = localStorage.getItem(FRONTIER_GROUPS_STORAGE_KEY)
                    frontierInput.value = storedFrontierGroups || computeFrontierGroupsFromTeams(parseInt(frontierTeamsInput.value, 10))
                    Object.assign(frontierInput.style, frontierFieldStyle)
                    frontierGroupsWrapper.appendChild(frontierInput)
                    frontierPanel.appendChild(frontierGroupsWrapper)

                    function flashInvalidInput(input) {
                        const originalBorder = input.style.border
                        const originalBackground = input.style.background
                        input.style.border = '1px solid #ff4444'
                        input.style.background = 'rgba(255,68,68,0.25)'
                        setTimeout(() => {
                            input.style.border = originalBorder
                            input.style.background = originalBackground
                        }, 1000)
                    }


                    const frontierStartButton = document.createElement('button')
                    frontierStartButton.textContent = 'Start frontier'
                    Object.assign(frontierStartButton.style, greenButtonStyle, {
                        width: 'fit-content',
                        display: 'block',
                        marginLeft: 'auto',
                        marginRight: 'auto'
                    })
                    frontierStartButton.onmouseenter = () => {
                        frontierStartButton.style.filter = 'brightness(1.12)'
                    }
                    frontierStartButton.onmouseleave = () => {
                        frontierStartButton.style.filter = 'brightness(1)'
                    }
                    frontierPanel.appendChild(frontierStartButton)

                    frontierStartButton.addEventListener('click', (e) => {
                        e.stopPropagation()

                        const pairs = parseFrontierGroups(frontierInput.value)
                        if (!pairs) {
                            flashInvalidInput(frontierInput)
                            return
                        }

                        const attempts = parseInt(frontierAttemptsInput.value, 10)
                        if (!Number.isInteger(attempts) || attempts < 1) {
                            flashInvalidInput(frontierAttemptsInput)
                            return
                        }

                        const teams = parseInt(frontierTeamsInput.value, 10)
                        if (!Number.isInteger(teams) || teams < 1) {
                            flashInvalidInput(frontierTeamsInput)
                            return
                        }

                        localStorage.setItem(FRONTIER_ATTEMPTS_STORAGE_KEY, attempts)
                        localStorage.setItem(FRONTIER_TEAMS_STORAGE_KEY, teams)
                        localStorage.setItem(FRONTIER_GROUPS_STORAGE_KEY, frontierInput.value)
                        dailyPopup.style.display = 'none'
                        runFrontier(pairs, attempts, teams)
                    })
                }

                // =========== DELAYS ===========
                function buildDelaysPanel() {
                    const delaysPanel = makeDailyPopupPanel('Delays', '⏱️')
                    const delaysTitle = document.createElement('div')
                    delaysTitle.textContent = 'Delays'
                    Object.assign(delaysTitle.style, {
                        fontWeight: 'bold',
                        marginBottom: '8px',
                        color: '#eef7ff',
                        textAlign: 'center'
                    })
                    delaysPanel.appendChild(delaysTitle)

                    // ---------- delays multiplier ----------
                    const selectFactor = document.createElement('select')
                    selectFactor.id = 'delayFactor'
                    selectStyle(selectFactor)

                    const factor1 = document.createElement('option')
                    factor1.value = '1.0'
                    factor1.selected = delayFactor == 1.0
                    factor1.textContent = '1x'

                    const factor11 = document.createElement('option')
                    factor11.value = '1.1'
                    factor11.selected = delayFactor == 1.1
                    factor11.textContent = '1.1x'

                    const factor12 = document.createElement('option')
                    factor12.value = '1.2'
                    factor12.selected = delayFactor == 1.2
                    factor12.textContent = '1.2x'

                    const factor15 = document.createElement('option')
                    factor15.value = '1.5'
                    factor15.selected = delayFactor == 1.5
                    factor15.textContent = '1.5x'

                    const factor20 = document.createElement('option')
                    factor20.value = '2.0'
                    factor20.selected = delayFactor == 2.0
                    factor20.textContent = '2x'

                    const factor30 = document.createElement('option')
                    factor30.value = '3.0'
                    factor30.selected = delayFactor == 3.0
                    factor30.textContent = '3x'

                    selectFactor.append(
                        factor1,
                        factor11,
                        factor12,
                        factor15,
                        factor20,
                        factor30
                    )

                    const delayFactorRow = document.createElement('div')
                    Object.assign(delayFactorRow.style, {
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: '8px',
                        marginBottom: '6px'
                    })
                    const delayFactorLabel = document.createElement('span')
                    delayFactorLabel.textContent = 'Delays multiplier'
                    Object.assign(delayFactorLabel.style, {
                        flex: '1',
                        color: '#bcd6f5',
                        fontSize: '11px'
                    })
                    delayFactorRow.appendChild(delayFactorLabel)
                    delayFactorRow.appendChild(selectFactor)
                    delaysPanel.appendChild(delayFactorRow)

                    const DELAY_SETTINGS = [
                        { key: 'GAME_LOAD_TIMEOUT', label: 'Game initialization min time', defaultValue: 10000, getValue: () => GAME_LOAD_TIMEOUT, setValue: v => { GAME_LOAD_TIMEOUT = v } },
                        { key: 'DELAY_CHECK_CYCLE', label: 'Max wait time until any required screen appears', defaultValue: 5000, getValue: () => DELAY_CHECK_CYCLE, setValue: v => { DELAY_CHECK_CYCLE = v } },
                        { key: 'DELAY_AFTER_CLICKING_GUILD', label: 'Delay after clicking on "Guild"', defaultValue: 5000, getValue: () => DELAY_AFTER_CLICKING_GUILD, setValue: v => { DELAY_AFTER_CLICKING_GUILD = v } },
                        { key: 'DELAY_AFTER_CLICKING_DUNGEON', label: 'Delay after clicking on "Dungeon"', defaultValue: 5000, getValue: () => DELAY_AFTER_CLICKING_DUNGEON, setValue: v => { DELAY_AFTER_CLICKING_DUNGEON = v } },
                        { key: 'EXTRA_GATE_DELAY_FIRST_FLOOR', label: 'Extra delay for the first floor gate', defaultValue: 500, getValue: () => EXTRA_GATE_DELAY_FIRST_FLOOR, setValue: v => { EXTRA_GATE_DELAY_FIRST_FLOOR = v } },
                        { key: 'EXTRA_WALK_DELAY_FIRST_FLOOR', label: 'Extra walk delay for the first floor', defaultValue: 2000, getValue: () => EXTRA_WALK_DELAY_FIRST_FLOOR, setValue: v => { EXTRA_WALK_DELAY_FIRST_FLOOR = v } },
                        { key: 'EXTRA_FLOOR_DELAY_FIRST_FLOOR', label: 'Extra floor delay for the first floor', defaultValue: 3000, getValue: () => EXTRA_FLOOR_DELAY_FIRST_FLOOR, setValue: v => { EXTRA_FLOOR_DELAY_FIRST_FLOOR = v } },
                        { key: 'EXTRA_DELAY_BEFORE_CONFIRM_BATTLE', label: 'Extra delay after HP check', defaultValue: 0, getValue: () => EXTRA_DELAY_BEFORE_CONFIRM_BATTLE, setValue: v => { EXTRA_DELAY_BEFORE_CONFIRM_BATTLE = v } },
                        { key: 'DELAY_FOR_TITANS_WALK', label: 'Extra delay after battle confirmation', defaultValue: 500, getValue: () => DELAY_FOR_TITANS_WALK, setValue: v => { DELAY_FOR_TITANS_WALK = v } },
                        { key: 'DELAY_AFTER_CLICKING_AUTOBATTLE', label: 'Min battle duration', defaultValue: 500, getValue: () => DELAY_AFTER_CLICKING_AUTOBATTLE, setValue: v => { DELAY_AFTER_CLICKING_AUTOBATTLE = v } },
                        { key: 'DELAY_AFTER_GATE_CLICKED', label: 'Extra delay after clicking on lvl gate', defaultValue: 500, getValue: () => DELAY_AFTER_GATE_CLICKED, setValue: v => { DELAY_AFTER_GATE_CLICKED = v } },
                        { key: 'DELAY_AFTER_ROOM_CLICKED', label: 'Extra delay after chosing a correct room', defaultValue: 0, getValue: () => DELAY_AFTER_ROOM_CLICKED, setValue: v => { DELAY_AFTER_ROOM_CLICKED = v } },
                        { key: 'DELAY_AFTER_CLICKING_FLOOR_REWARD', label: 'Extra delay after clicking on ¨finish floor¨', defaultValue: 1000, getValue: () => DELAY_AFTER_CLICKING_FLOOR_REWARD, setValue: v => { DELAY_AFTER_CLICKING_FLOOR_REWARD = v } },
                        { key: 'DELAY_AFTER_FINISHING_FLOOR', label: 'Extra delay after accepting floor reward', defaultValue: 1000, getValue: () => DELAY_AFTER_FINISHING_FLOOR, setValue: v => { DELAY_AFTER_FINISHING_FLOOR = v } }
                    ]

                    DELAY_SETTINGS.forEach(setting => {
                        const input = document.createElement('input')
                        input.type = 'number'
                        input.step = '1'
                        input.min = '0'
                        input.value = setting.getValue()
                        Object.assign(input.style, inputStyle)
                        input.style.textAlign = 'center'
                        input.style.width = '70px'
                        setting.input = input

                        const row = document.createElement('div')
                        Object.assign(row.style, {
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            gap: '8px',
                            marginBottom: '6px'
                        })
                        const label = document.createElement('span')
                        label.textContent = setting.label
                        label.title = setting.key
                        Object.assign(label.style, {
                            flex: '1',
                            color: '#bcd6f5',
                            fontSize: '11px'
                        })
                        row.appendChild(label)
                        row.appendChild(input)
                        delaysPanel.appendChild(row)
                    })

                    const delaysButtonsRow = document.createElement('div')
                    Object.assign(delaysButtonsRow.style, {
                        display: 'flex',
                        justifyContent: 'center',
                        gap: '8px',
                        marginTop: '10px'
                    })

                    const delaysSaveButton = document.createElement('button')
                    delaysSaveButton.textContent = 'Save'
                    Object.assign(delaysSaveButton.style, greenButtonStyle, {
                        width: 'fit-content'
                    })
                    delaysSaveButton.onmouseenter = () => {
                        delaysSaveButton.style.filter = 'brightness(1.12)'
                    }
                    delaysSaveButton.onmouseleave = () => {
                        delaysSaveButton.style.filter = 'brightness(1)'
                    }
                    delaysSaveButton.addEventListener('click', (e) => {
                        e.stopPropagation()
                        DELAY_SETTINGS.forEach(setting => {
                            const value = parseInt(setting.input.value, 10) || 0
                            setting.setValue(value)
                            localStorage.setItem(setting.key, value)
                            setting.input.value = value
                        })
                    })
                    delaysButtonsRow.appendChild(delaysSaveButton)

                    const delaysResetButton = document.createElement('button')
                    delaysResetButton.textContent = 'Reset to defaults'
                    Object.assign(delaysResetButton.style, greenButtonStyle, {
                        width: 'fit-content'
                    })
                    delaysResetButton.onmouseenter = () => {
                        delaysResetButton.style.filter = 'brightness(1.12)'
                    }
                    delaysResetButton.onmouseleave = () => {
                        delaysResetButton.style.filter = 'brightness(1)'
                    }
                    delaysResetButton.addEventListener('click', (e) => {
                        e.stopPropagation()
                        DELAY_SETTINGS.forEach(setting => {
                            setting.setValue(setting.defaultValue)
                            localStorage.setItem(setting.key, setting.defaultValue)
                            setting.input.value = setting.defaultValue
                        })
                    })
                    delaysButtonsRow.appendChild(delaysResetButton)

                    delaysPanel.appendChild(delaysButtonsRow)
                }

                // =========== SETTINGS ===========
                function buildSettingsPanel() {
                    const settingsPanel = makeDailyPopupPanel('Settings', '⚙️')
                    const settingsTitle = document.createElement('div')
                    settingsTitle.textContent = 'Settings'
                    Object.assign(settingsTitle.style, {
                        fontWeight: 'bold',
                        marginBottom: '8px',
                        color: '#eef7ff',
                        textAlign: 'center'
                    })
                    settingsPanel.appendChild(settingsTitle)

                    const settingsVersion = document.createElement('div')
                    settingsVersion.textContent = 'version ' + SCRIPT_VERSION
                    Object.assign(settingsVersion.style, {
                        color: '#8fa8c4',
                        fontSize: '11px',
                        textAlign: 'center',
                        marginBottom: '10px'
                    })
                    settingsPanel.appendChild(settingsVersion)

                    // Every coordinate in the script was calibrated on a 1879x859 game area. The game lays
                    // its UI out by the shape of the screen, so on a clearly different shape clicks and
                    // checks would miss. Measured so far: a desktop browser 2.19:1, an Android tablet in
                    // landscape ~2.17:1 - the same, so there is a single set of coordinates for now.
                    const CALIBRATED_ASPECT = 1879 / 859
                    const DISPLAY_ASPECT_TOLERANCE = 0.05
                    const settingsDisplay = document.createElement('div')
                    Object.assign(settingsDisplay.style, {
                        fontSize: '12px',
                        textAlign: 'center',
                        marginBottom: '10px'
                    })
                    settingsPanel.appendChild(settingsDisplay)

                    function updateDisplayFit() {
                        if (!(gameArea.width > 0 && gameArea.height > 0)) return
                        const aspect = gameArea.width / gameArea.height
                        const fits = Math.abs(aspect / CALIBRATED_ASPECT - 1) <= DISPLAY_ASPECT_TOLERANCE
                        settingsDisplay.textContent = 'Display: ' + Math.round(gameArea.width) + 'x' + Math.round(gameArea.height) +
                            ' (' + aspect.toFixed(2) + ':1) - ' +
                            (fits ? 'совпадает с калибровкой ' + CALIBRATED_ASPECT.toFixed(2) + ':1'
                                  : 'отличается от калибровки ' + CALIBRATED_ASPECT.toFixed(2) + ':1, клики и проверки могут промахиваться')
                        settingsDisplay.style.color = fits ? '#8fd18f' : '#ffb35c'
                    }
                    updateDisplayFit()
                    setInterval(updateDisplayFit, 2000)

                    function makeSettingCheckbox(labelText, storageKey, getValue, setValue) {
                        const label = document.createElement('label')
                        Object.assign(label.style, {
                            display: 'flex',
                            alignItems: 'center',
                            gap: '8px',
                            padding: '4px 2px',
                            cursor: 'pointer',
                            userSelect: 'none'
                        })
                        const checkbox = document.createElement('input')
                        checkbox.type = 'checkbox'
                        checkbox.checked = getValue()
                        checkbox.addEventListener('change', () => {
                            setValue(checkbox.checked)
                            localStorage.setItem(storageKey, String(checkbox.checked))
                        })
                        label.appendChild(checkbox)
                        label.appendChild(document.createTextNode(labelText))
                        settingsPanel.appendChild(label)
                    }

                    makeSettingCheckbox('Log all actions', 'LOG_ACTIONS', () => LOG_ACTIONS, v => { LOG_ACTIONS = v })
                    makeSettingCheckbox('Preserve log on reload', 'PRESERVE_LOG', () => PRESERVE_LOG, v => { PRESERVE_LOG = v })
                    makeSettingCheckbox('Reload on game crash', 'RELOAD_ON_GAME_CRASH', () => RELOAD_ON_GAME_CRASH, v => { RELOAD_ON_GAME_CRASH = v })

                    // not persisted to localStorage - always starts disabled
                    const debugLabel = document.createElement('label')
                    Object.assign(debugLabel.style, {
                        display: 'flex',
                        alignItems: 'center',
                        gap: '8px',
                        padding: '4px 2px',
                        cursor: 'pointer',
                        userSelect: 'none'
                    })
                    const debugCheckbox = document.createElement('input')
                    debugCheckbox.type = 'checkbox'
                    debugCheckbox.checked = DEBUG_CLICKS
                    debugCheckbox.addEventListener('change', () => {
                        DEBUG_CLICKS = debugCheckbox.checked
                        if (DEBUG_CLICKS) {
                            gameCanvas.addEventListener('click', logMouse)
                        } else {
                            gameCanvas.removeEventListener('click', logMouse)
                        }
                    })
                    debugLabel.appendChild(debugCheckbox)
                    debugLabel.appendChild(document.createTextNode('Log all clicks and colors'))
                    settingsPanel.appendChild(debugLabel)

                    // =========== SCREEN CHECK ===========
                    const screenCheckTitle = document.createElement('div')
                    screenCheckTitle.textContent = 'Screen check'
                    Object.assign(screenCheckTitle.style, {
                        fontWeight: 'bold',
                        marginTop: '16px',
                        marginBottom: '8px',
                        color: '#eef7ff',
                        textAlign: 'center'
                    })
                    settingsPanel.appendChild(screenCheckTitle)

                    const screenCheckHint = document.createElement('div')
                    screenCheckHint.textContent = 'Paste a pixels array, e.g. [{"x":0.5, "y":0.5, "color":[51,132,202], "threshold":10}]'
                    Object.assign(screenCheckHint.style, {
                        color: '#8fa8c4',
                        fontSize: '11px',
                        marginBottom: '6px'
                    })
                    settingsPanel.appendChild(screenCheckHint)

                    const screenCheckInput = document.createElement('textarea')
                    screenCheckInput.id = 'screenCheckInput'
                    screenCheckInput.rows = 4
                    screenCheckInput.placeholder = '[{"x":0.5, "y":0.5, "color":[51,132,202], "threshold":10}]'
                    Object.assign(screenCheckInput.style, inputStyle, {
                        display: 'block',
                        width: '100%',
                        boxSizing: 'border-box',
                        resize: 'vertical',
                        fontFamily: 'monospace',
                        fontSize: '11px',
                        marginBottom: '8px'
                    })
                    settingsPanel.appendChild(screenCheckInput)

                    // accepts strict JSON as well as the unquoted-key JS-object-literal shape
                    // produced by the "Log all clicks and colors" debug option
                    function parsePixelsInput(text) {
                        const trimmed = text.trim()
                        if (!trimmed) throw new Error('input is empty')
                        try {
                            return JSON.parse(trimmed)
                        } catch {
                            return new Function('return (' + trimmed + ')')()
                        }
                    }

                    const screenCheckButton = document.createElement('button')
                    screenCheckButton.textContent = 'Check'
                    Object.assign(screenCheckButton.style, greenButtonStyle, {
                        width: 'fit-content',
                        display: 'block',
                        marginLeft: 'auto',
                        marginRight: 'auto'
                    })
                    screenCheckButton.onmouseenter = () => {
                        screenCheckButton.style.filter = 'brightness(1.12)'
                    }
                    screenCheckButton.onmouseleave = () => {
                        screenCheckButton.style.filter = 'brightness(1)'
                    }
                    screenCheckButton.addEventListener('click', async (e) => {
                        e.stopPropagation()

                        let pixels
                        try {
                            pixels = parsePixelsInput(screenCheckInput.value)
                        } catch (err) {
                            addError('Screen check: failed to parse pixels input - ' + err.message)
                            return
                        }
                        if (!Array.isArray(pixels)) {
                            pixels = [pixels]
                        }
                        if (pixels.length === 0) {
                            addError('Screen check: input must be a non-empty array of pixels')
                            return
                        }

                        await checkScreen(pixels)
                    })
                    settingsPanel.appendChild(screenCheckButton)

                    // =========== REMOTE CONTROL ===========
                    const remoteControlTitle = document.createElement('div')
                    remoteControlTitle.textContent = 'Remote control'
                    Object.assign(remoteControlTitle.style, {
                        fontWeight: 'bold',
                        marginTop: '16px',
                        marginBottom: '8px',
                        color: '#eef7ff',
                        textAlign: 'center'
                    })
                    settingsPanel.appendChild(remoteControlTitle)

                    const remoteControlLabel = document.createElement('label')
                    Object.assign(remoteControlLabel.style, {
                        display: 'flex',
                        alignItems: 'center',
                        gap: '8px',
                        padding: '4px 2px',
                        cursor: 'pointer',
                        userSelect: 'none',
                        marginBottom: '8px'
                    })
                    const remoteControlCheckbox = document.createElement('input')
                    remoteControlCheckbox.type = 'checkbox'
                    remoteControlCheckbox.checked = TELEGRAM_REMOTE_CONTROL
                    remoteControlLabel.appendChild(remoteControlCheckbox)
                    remoteControlLabel.appendChild(document.createTextNode('Enable telegram remote control and logs'))
                    settingsPanel.appendChild(remoteControlLabel)

                    function makeRemoteControlField(labelText, defaultValue, type) {
                        const wrapper = document.createElement('label')
                        Object.assign(wrapper.style, {
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            gap: '8px',
                            marginBottom: '8px'
                        })
                        const label = document.createElement('span')
                        label.textContent = labelText
                        Object.assign(label.style, {
                            color: '#bcd6f5',
                            fontSize: '12px'
                        })
                        const input = document.createElement('input')
                        input.type = type
                        input.value = defaultValue
                        Object.assign(input.style, inputStyle)
                        input.style.textAlign = 'center'
                        input.style.width = '160px'
                        wrapper.appendChild(label)
                        wrapper.appendChild(input)
                        settingsPanel.appendChild(wrapper)
                        return input
                    }

                    const telegramUrlInput = makeRemoteControlField('Control URL:', TELEGRAM_CONTROL_URL, 'text')
                    const telegramPollIntervalInput = makeRemoteControlField('Poll interval (ms):', TELEGRAM_POLL_INTERVAL, 'number')
                    const telegramNotifyFloorsInput = makeRemoteControlField('Notify every N floors:', TELEGRAM_NOTIFY_EVERY_N_FLOORS, 'number')

                    function setRemoteControlFieldsDisabled(disabled) {
                        [telegramUrlInput, telegramPollIntervalInput, telegramNotifyFloorsInput].forEach(input => {
                            input.disabled = disabled
                            input.style.opacity = disabled ? '0.5' : '1'
                        })
                    }
                    setRemoteControlFieldsDisabled(!remoteControlCheckbox.checked)
                    remoteControlCheckbox.addEventListener('change', () => {
                        setRemoteControlFieldsDisabled(!remoteControlCheckbox.checked)
                    })

                    const remoteControlSaveButton = document.createElement('button')
                    remoteControlSaveButton.textContent = 'Save'
                    Object.assign(remoteControlSaveButton.style, greenButtonStyle, {
                        width: 'fit-content',
                        display: 'block',
                        marginTop: '4px',
                        marginLeft: 'auto',
                        marginRight: 'auto'
                    })
                    remoteControlSaveButton.onmouseenter = () => {
                        remoteControlSaveButton.style.filter = 'brightness(1.12)'
                    }
                    remoteControlSaveButton.onmouseleave = () => {
                        remoteControlSaveButton.style.filter = 'brightness(1)'
                    }
                    remoteControlSaveButton.addEventListener('click', (e) => {
                        e.stopPropagation()
                        TELEGRAM_REMOTE_CONTROL = remoteControlCheckbox.checked
                        TELEGRAM_CONTROL_URL = telegramUrlInput.value.trim() || TELEGRAM_CONTROL_URL
                        TELEGRAM_POLL_INTERVAL = parseInt(telegramPollIntervalInput.value, 10) || TELEGRAM_POLL_INTERVAL
                        TELEGRAM_NOTIFY_EVERY_N_FLOORS = parseInt(telegramNotifyFloorsInput.value, 10) || TELEGRAM_NOTIFY_EVERY_N_FLOORS

                        localStorage.setItem('TELEGRAM_REMOTE_CONTROL', String(TELEGRAM_REMOTE_CONTROL))
                        localStorage.setItem('TELEGRAM_CONTROL_URL', TELEGRAM_CONTROL_URL)
                        localStorage.setItem('TELEGRAM_POLL_INTERVAL', String(TELEGRAM_POLL_INTERVAL))
                        localStorage.setItem('TELEGRAM_NOTIFY_EVERY_N_FLOORS', String(TELEGRAM_NOTIFY_EVERY_N_FLOORS))

                        telegramUrlInput.value = TELEGRAM_CONTROL_URL
                        telegramPollIntervalInput.value = TELEGRAM_POLL_INTERVAL
                        telegramNotifyFloorsInput.value = TELEGRAM_NOTIFY_EVERY_N_FLOORS
                    })
                    settingsPanel.appendChild(remoteControlSaveButton)

                    const remoteControlHint = document.createElement('div')
                    remoteControlHint.textContent = 'Reload the page to apply Telegram settings'
                    Object.assign(remoteControlHint.style, {
                        marginTop: '6px',
                        color: '#8fa8c4',
                        fontSize: '11px',
                        textAlign: 'center',
                        fontStyle: 'italic'
                    })
                    settingsPanel.appendChild(remoteControlHint)
                }

                // =========== LOG ===========
                // Errors and reloads only - the game path keeps going to the toolbar log as before.
                // This is what to send over when something needs to be looked into.
                function buildLogPanel() {
                    const logPanel = makeDailyPopupPanel('Log', '🩺')

                    const logTitle = document.createElement('div')
                    logTitle.textContent = 'Error log'
                    Object.assign(logTitle.style, {
                        fontWeight: 'bold',
                        marginBottom: '8px',
                        color: '#eef7ff',
                        textAlign: 'center'
                    })
                    logPanel.appendChild(logTitle)

                    const logToggle = document.createElement('label')
                    Object.assign(logToggle.style, {
                        display: 'flex',
                        alignItems: 'center',
                        gap: '8px',
                        padding: '4px 2px',
                        cursor: 'pointer',
                        userSelect: 'none'
                    })
                    const logCheckbox = document.createElement('input')
                    logCheckbox.type = 'checkbox'
                    logCheckbox.checked = DIAG_LOG_ENABLED
                    logCheckbox.addEventListener('change', () => {
                        DIAG_LOG_ENABLED = logCheckbox.checked
                        localStorage.setItem('DIAG_LOG', String(DIAG_LOG_ENABLED))
                    })
                    logToggle.appendChild(logCheckbox)
                    logToggle.appendChild(document.createTextNode('Collect errors and reload reasons'))
                    logPanel.appendChild(logToggle)

                    const logHint = document.createElement('div')
                    logHint.textContent = 'Every page error and every reload with its reason. Survives reloads, keeps the last ' + DIAG_LOG_MAX + ' entries.'
                    Object.assign(logHint.style, {
                        color: '#8fa8c4',
                        fontSize: '11px',
                        margin: '6px 0'
                    })
                    logPanel.appendChild(logHint)

                    const logMemory = document.createElement('div')
                    Object.assign(logMemory.style, {
                        color: '#bcd6f5',
                        fontSize: '12px',
                        fontFamily: 'monospace',
                        margin: '6px 0'
                    })
                    logPanel.appendChild(logMemory)

                    const logBox = document.createElement('textarea')
                    logBox.readOnly = true
                    logBox.rows = 14
                    logBox.placeholder = 'No errors recorded yet'
                    Object.assign(logBox.style, inputStyle, {
                        display: 'block',
                        width: '100%',
                        boxSizing: 'border-box',
                        resize: 'vertical',
                        fontFamily: 'monospace',
                        fontSize: '11px',
                        marginBottom: '8px'
                    })
                    logPanel.appendChild(logBox)

                    function renderLog() {
                        const jsHeap = performance.memory
                            ? '  |  JS-куча ' + Math.round(performance.memory.usedJSHeapSize / 1048576) + ' МБ'
                            : ''
                        logMemory.textContent = describeWasmHeap() + jsHeap + '  |  ' + describeGameGeometry()

                        const text = formatDiagLog()
                        if (logBox.value === text) return
                        const atBottom = logBox.scrollTop + logBox.clientHeight >= logBox.scrollHeight - 4
                        logBox.value = text
                        if (atBottom) logBox.scrollTop = logBox.scrollHeight
                    }

                    const logButtonsRow = document.createElement('div')
                    Object.assign(logButtonsRow.style, {
                        display: 'flex',
                        gap: '8px',
                        justifyContent: 'center'
                    })
                    logPanel.appendChild(logButtonsRow)

                    function makeLogButton(text, onClick) {
                        const button = document.createElement('button')
                        button.textContent = text
                        Object.assign(button.style, greenButtonStyle, { width: 'fit-content' })
                        button.onmouseenter = () => {
                            button.style.filter = 'brightness(1.12)'
                        }
                        button.onmouseleave = () => {
                            button.style.filter = 'brightness(1)'
                        }
                        button.addEventListener('click', (e) => {
                            e.stopPropagation()
                            onClick(button)
                        })
                        logButtonsRow.appendChild(button)
                        return button
                    }

                    makeLogButton('Copy', (button) => {
                        const text = formatDiagLog()
                        if (!text) return
                        // the clipboard API needs the document focused, which it is not while the
                        // game canvas holds focus - the textarea selection path always works here
                        logBox.select()
                        document.execCommand('copy')
                        const original = button.textContent
                        button.textContent = 'Copied'
                        setTimeout(() => { button.textContent = original }, 1200)
                    })

                    makeLogButton('Clear', () => {
                        localStorage.setItem(DIAG_LOG_KEY, '[]')
                        renderLog()
                    })

                    renderLog()
                    // cheap refresh: only redraws while the tab is actually open
                    setInterval(() => {
                        if (logPanel.style.display !== 'none') renderLog()
                    }, 2000)
                }

                // =========== RECORDER ===========
                function buildRecorderPanel() {
                    const recPanel = makeDailyPopupPanel('Recorder', '⏺️')

                    const recTitle = document.createElement('div')
                    recTitle.textContent = 'Recorder'
                    Object.assign(recTitle.style, {
                        fontWeight: 'bold',
                        marginBottom: '8px',
                        color: '#eef7ff',
                        textAlign: 'center'
                    })
                    recPanel.appendChild(recTitle)

                    const recHint = document.createElement('div')
                    recHint.textContent = 'Запись для диагностики. Нажми «Начать запись» и пройди руками нужные экраны. ' +
                        'Перед каждым шагом жми «Отметка» и коротко подпиши, что делаешь. В конце - «Копировать» и пришли текст. ' +
                        'Запись продолжается и после перезагрузки страницы, пока её не остановить.'
                    Object.assign(recHint.style, {
                        color: '#8fa8c4',
                        fontSize: '11px',
                        margin: '0 0 8px'
                    })
                    recPanel.appendChild(recHint)

                    const recStatus = document.createElement('div')
                    Object.assign(recStatus.style, {
                        fontSize: '12px',
                        fontFamily: 'monospace',
                        margin: '0 0 8px'
                    })
                    recPanel.appendChild(recStatus)

                    const recButtons = document.createElement('div')
                    Object.assign(recButtons.style, {
                        display: 'flex',
                        flexWrap: 'wrap',
                        gap: '8px',
                        justifyContent: 'center',
                        marginBottom: '8px'
                    })
                    recPanel.appendChild(recButtons)

                    const recBox = document.createElement('textarea')
                    recBox.readOnly = true
                    recBox.rows = 12
                    recBox.placeholder = 'Пока ничего не записано'
                    Object.assign(recBox.style, inputStyle, {
                        display: 'block',
                        width: '100%',
                        boxSizing: 'border-box',
                        resize: 'vertical',
                        fontFamily: 'monospace',
                        fontSize: '11px'
                    })
                    recPanel.appendChild(recBox)

                    function makeRecButton(text, onClick) {
                        const button = document.createElement('button')
                        button.textContent = text
                        Object.assign(button.style, greenButtonStyle, { width: 'fit-content' })
                        button.addEventListener('click', (e) => {
                            e.stopPropagation()
                            onClick(button)
                            render()
                        })
                        recButtons.appendChild(button)
                        return button
                    }

                    const toggleButton = makeRecButton('Начать запись', () => {
                        if (recOn) recStop()
                        else recStart()
                    })
                    makeRecButton('Отметка', () => {
                        recMark(prompt('Что сейчас делаешь? Например: «нажимаю крестик»') || '')
                    })
                    makeRecButton('Копировать', async (button) => {
                        recPersist()
                        const text = recFormat()
                        const copied = await copyToClipboard(text)
                        if (!copied) {
                            // nothing worked: leave the whole text selected, a long press copies it on a tablet
                            recBox.value = text
                            recBox.focus()
                            recBox.select()
                        }
                        const original = button.textContent
                        button.textContent = copied ? 'Скопировано' : 'Выдели текст вручную'
                        setTimeout(() => { button.textContent = original }, 1500)
                    })
                    makeRecButton('Очистить', () => {
                        if (confirm('Удалить всю запись?')) recClear()
                    })

                    function render() {
                        if (recOn) {
                            const sec = Math.round((Date.now() - recStartedAt) / 1000)
                            recStatus.textContent = '● идёт запись ' + Math.floor(sec / 60) + ':' + String(sec % 60).padStart(2, '0') +
                                (recCurrentScreen ? '  |  экран: ' + recCurrentScreen : '') + '  |  строк: ' + recLines.length
                            recStatus.style.color = '#ff8a8a'
                        } else {
                            recStatus.textContent = 'запись остановлена  |  строк: ' + recLines.length
                            recStatus.style.color = '#8fa8c4'
                        }
                        toggleButton.textContent = recOn ? 'Остановить запись' : 'Начать запись'

                        const text = recLines.join('\n')
                        if (recBox.value !== text) {
                            const atBottom = recBox.scrollTop + recBox.clientHeight >= recBox.scrollHeight - 4
                            recBox.value = text
                            if (atBottom) recBox.scrollTop = recBox.scrollHeight
                        }
                    }

                    render()
                    setInterval(() => {
                        if (recPanel.style.display !== 'none') render()
                    }, 1000)
                }

                buildDungeonPanel()
                buildFrontierPanel()
                buildDailyTasksPanel()
                const { repeatClickButton, stopRecordingClicks } = buildRepeatClickPanel()
                buildDelaysPanel()
                buildSettingsPanel()
                buildLogPanel()
                buildRecorderPanel()

                activateDailyPopupSection(dailyPopupSections[0])

                document.body.appendChild(dailyPopup)

                return { dailyPopup, repeatClickButton, stopRecordingClicks }
            }

            // ============================================================
            // LOGS POPUP
            // ============================================================
            function buildLogsPopup(latestLogEl) {
                // ---------- logs button + popup ----------
                const logsButton = document.createElement('button')
                logsButton.id = 'logsButton'
                logsButton.textContent = '🔽'
                logsButton.title = 'Logs'

                Object.assign(logsButton.style, {
                    background: 'transparent',
                    border: 'none',
                    padding: '0',
                    fontSize: '18px',
                    lineHeight: '1',
                    cursor: 'pointer',
                    opacity: '0.75',
                    transition: '0.15s ease'
                })
                logsButton.onmouseenter = () => {
                    logsButton.style.opacity = '1'
                }
                logsButton.onmouseleave = () => {
                    logsButton.style.opacity = '0.75'
                }

                const logsPopup = document.createElement('div')
                logsPopup.id = 'logsPopup'
                Object.assign(logsPopup.style, {
                    position: 'fixed',
                    display: 'none',
                    zIndex: '9999999',
                    boxSizing: 'border-box',
                    padding: '12px',
                    border: '1px solid rgba(120,180,255,0.5)',
                    borderRadius: '10px',
                    background: 'linear-gradient(180deg, rgba(20,30,55,0.98) 0%, rgba(8,12,25,0.98) 100%)',
                    boxShadow: '0 0 18px rgba(0,140,255,0.3)',
                    color: '#d9ecff',
                    fontSize: '14px',
                    fontFamily: 'Trebuchet MS, Verdana, sans-serif',
                    backdropFilter: 'blur(4px)'
                })

                const logsTitle = document.createElement('div')
                logsTitle.textContent = 'Recent errors'
                Object.assign(logsTitle.style, {
                    fontWeight: 'bold',
                    marginBottom: '8px',
                    color: '#eef7ff',
                    textAlign: 'center'
                })
                logsPopup.appendChild(logsTitle)

                const orangeButtonStyle = {
                    background: 'linear-gradient(180deg, #ffb15c 0%, #d3821e 50%, #8a4f0d 100%)',
                    color: '#fffdf5',
                    border: '1px solid #d5a45d',
                    borderRadius: '8px',
                    padding: '4px 12px',
                    fontWeight: 'bold',
                    cursor: 'pointer',
                    textShadow: '0 1px 2px rgba(0,0,0,0.7)',
                    boxShadow: 'inset 0 2px 3px rgba(255,255,255,0.35), inset 0 -4px 6px rgba(70,35,0,0.35)',
                    transition: '0.15s ease'
                }

                const logsButtonsRow = document.createElement('div')
                Object.assign(logsButtonsRow.style, {
                    display: 'flex',
                    justifyContent: 'center',
                    gap: '8px',
                    marginBottom: '8px'
                })
                logsPopup.appendChild(logsButtonsRow)

                const copyErrorsButton = document.createElement('button')
                copyErrorsButton.textContent = 'Copy 📋'
                Object.assign(copyErrorsButton.style, greenButtonStyle, {
                    width: 'fit-content'
                })
                copyErrorsButton.onmouseenter = () => {
                    copyErrorsButton.style.filter = 'brightness(1.12)'
                }
                copyErrorsButton.onmouseleave = () => {
                    copyErrorsButton.style.filter = 'brightness(1)'
                }
                copyErrorsButton.addEventListener('click', (e) => {
                    e.stopPropagation()
                    const text = Array.from(errorContainerEl.querySelectorAll('div')).map(s => s.textContent).join('\n')
                    copyToClipboard(text)
                })
                logsButtonsRow.appendChild(copyErrorsButton)

                const clearErrorsButton = document.createElement('button')
                clearErrorsButton.textContent = 'Clear 🗑️'
                Object.assign(clearErrorsButton.style, orangeButtonStyle, {
                    width: 'fit-content'
                })
                clearErrorsButton.onmouseenter = () => {
                    clearErrorsButton.style.filter = 'brightness(1.12)'
                }
                clearErrorsButton.onmouseleave = () => {
                    clearErrorsButton.style.filter = 'brightness(1)'
                }
                clearErrorsButton.addEventListener('click', (e) => {
                    e.stopPropagation()
                    errorContainerEl.innerHTML = ''
                    if (PRESERVE_LOG) {
                        localStorage.removeItem(PERSISTED_LOGS_KEY)
                    }
                })
                logsButtonsRow.appendChild(clearErrorsButton)

                const errorContainerEl = document.createElement('div')
                errorContainerEl.id = 'errorContainer'
                Object.assign(errorContainerEl.style, {
                    color: 'white',
                    fontSize: '12px',
                    fontFamily: 'monospace',
                    maxHeight: '500px',
                    overflowY: 'auto',
                    cursor: 'pointer'
                })
                logsPopup.appendChild(errorContainerEl)

                if (PRESERVE_LOG) {
                    try {
                        const savedLogs = JSON.parse(localStorage.getItem(PERSISTED_LOGS_KEY))
                        if (Array.isArray(savedLogs)) {
                            savedLogs.forEach(text => {
                                const span = document.createElement('div')
                                span.textContent = text
                                errorContainerEl.appendChild(span)
                            })
                            errorContainerEl.scrollTop = errorContainerEl.scrollHeight
                        }
                    } catch {}
                }

                document.body.appendChild(logsPopup)

                function toggleLogsPopup() {
                    if (logsPopup.style.display === 'none') {
                        const rect = logLineBox.getBoundingClientRect()
                        logsPopup.style.left = `${rect.left}px`
                        logsPopup.style.top = `${rect.bottom + 6}px`
                        logsPopup.style.width = `${rect.width}px`
                        logsPopup.style.display = 'block'
                    } else {
                        logsPopup.style.display = 'none'
                    }
                }

                logsButton.addEventListener('click', (e) => {
                    e.stopPropagation()

                    const text = Array.from(errorContainerEl.querySelectorAll('div')).map(s => s.textContent).join('\n')
                    copyToClipboard(text)

                    toggleLogsPopup()
                })
                latestLogEl.addEventListener('click', (e) => {
                    e.stopPropagation()
                    toggleLogsPopup()
                })
                document.addEventListener('click', (e) => {
                    if (!logsPopup.contains(e.target) && e.target !== logsButton && e.target !== latestLogEl) {
                        logsPopup.style.display = 'none'
                    }
                })

                return { logsButton, logsPopup }
            }

            // ============================================================
            // ASSEMBLY
            // ============================================================
            const { container, dailyButton, latestLogEl } = buildToolbar()
            const { dailyPopup, repeatClickButton, stopRecordingClicks } = buildDailyPopup(dailyButton)

            dailyButton.addEventListener('click', async (e) => {
                e.stopPropagation()
                if (isRunningMacro != null && isRunningMacro != MACRO_REPEAT_CLICK) {
                    const stoppedMacro = isRunningMacro
                    const summary = getMacroSessionSummary()
                    await releaseWakeLock()
                    setActivated(dailyButton, false, BUTTON_TEXT_STOP_CUSTOM, BUTTON_TEXT_RUN_CUSTOM)
                    isRunningMacro = null
                    if (ranLongEnoughForResultsPopup()) {
                        showMacroErrorPopup(`Stopped: ${stoppedMacro}\n\n${summary}`)
                    }
                    return
                }

                if (isRecordingClicks || isRunningMacro == MACRO_REPEAT_CLICK) {
                    if (isRecordingClicks) {
                        stopRecordingClicks()
                    }
                    if (isRunningMacro == MACRO_REPEAT_CLICK) {
                        isRunningMacro = null
                        await releaseWakeLock()
                    }
                    setActivated(repeatClickButton, false, BUTTON_TEXT_STOP_REPEAT_CLICK, BUTTON_TEXT_RUN_REPEAT_CLICK)
                    setActivated(dailyButton, false, BUTTON_TEXT_STOP_CUSTOM, BUTTON_TEXT_RUN_CUSTOM)
                    return
                }

                if (dailyPopup.style.display === 'none') {
                    const rect = dailyButton.getBoundingClientRect()
                    dailyPopup.style.left = `${rect.left}px`
                    dailyPopup.style.top = `${rect.bottom + 6}px`
                    dailyPopup.style.display = 'block'
                } else {
                    dailyPopup.style.display = 'none'
                }
            })
            document.addEventListener('click', (e) => {
                if (!dailyPopup.contains(e.target) && e.target !== dailyButton) {
                    dailyPopup.style.display = 'none'
                }
            })

            const { logsButton, logsPopup } = buildLogsPopup(latestLogEl)

            const copyLineButton = document.createElement('button')
            copyLineButton.id = 'copyLineButton'
            copyLineButton.textContent = '📋'
            copyLineButton.title = 'Copy this line'

            Object.assign(copyLineButton.style, {
                background: 'transparent',
                border: 'none',
                padding: '0',
                fontSize: '18px',
                lineHeight: '1',
                cursor: 'pointer',
                opacity: '0.75',
                transition: '0.15s ease'
            })
            copyLineButton.onmouseenter = () => {
                copyLineButton.style.opacity = '1'
            }
            copyLineButton.onmouseleave = () => {
                copyLineButton.style.opacity = '0.75'
            }
            copyLineButton.addEventListener('click', (e) => {
                e.stopPropagation()
                copyToClipboard(latestLogEl.textContent)
            })

            const logLineBox = document.createElement('div')
            Object.assign(logLineBox.style, {
                display: 'flex',
                alignItems: 'center',
                gap: '6px',
                flex: '1 1 auto',
                minWidth: '0',
                height: '32px',
                boxSizing: 'border-box',
                borderRadius: '8px',
                border: 'none',
                background: 'rgba(6, 10, 20, 0.85)',
                padding: '2px 10px 2px 10px'
            })
            logLineBox.appendChild(latestLogEl)
            logLineBox.appendChild(copyLineButton)
            logLineBox.appendChild(logsButton)

            if (WARDEN) {
                if (chrome && chrome.runtime) {
                    const iconUrl = chrome.runtime.getURL('icons/icon-48.png')
                    const img = document.createElement('img')
                    img.src = iconUrl
                    img.style.width = '26px'
                    img.style.height = '26px'
                    container.appendChild(img)
                }
            }

            container.appendChild(dailyButton)
            container.appendChild(logLineBox)

            const header = document.getElementById('header')
            let headerLeftBlock = header.getElementsByClassName('header__left')[0]
            if (!headerLeftBlock) {
                headerLeftBlock = header.getElementByTagName('div')[0]
            }

            let headerRightBlock = header.getElementsByClassName('header__actions')[0]
            if (!headerRightBlock) {
                headerRightBlock = header.getElementByTagName('div')[1]
            }


            // toolbar sits between the two header blocks and must fill exactly the space
            // left over between them - the blocks keep their own size (never grow/shrink),
            // the toolbar is the only one that grows/shrinks (see container.style.flex/minWidth above)
            if (headerLeftBlock) {
                headerLeftBlock.style.flex = '0 0 auto'
            }
            if (headerRightBlock) {
                headerRightBlock.style.flex = '0 0 auto'
            }

            header.insertBefore(container, headerRightBlock || header.children[1])


            setActivated(dailyButton, false, BUTTON_TEXT_STOP_CUSTOM, BUTTON_TEXT_RUN_CUSTOM)
        }

        // checks each {x, y, color, threshold} pixel against the actual screen colors, returns true only if all match
        async function checkScreen(pixels, skipLogs = false) {
            const coords = pixels.map(p => [gameArea.width * p.x * canvasScaleX, gameArea.height * p.y * canvasScaleY])
            const actualColors = await readColorsAtCoords(coords)

            if (!skipLogs) addError('Screen check: checking ' + pixels.length + ' pixel(s)...')

            let matchCount = 0
            pixels.forEach((p, i) => {
                const expected = Array.isArray(p.color) ? p.color : [p.color, p.color, p.color]
                const threshold = p.threshold ?? COLORS_MATCH_THRESHOLD
                const actual = actualColors[i]
                const isMatch = colorsAreSame(actual, expected, threshold)
                if (isMatch) matchCount++

                if (!skipLogs) addError('  #' + (i + 1) + ' (x=' + p.x + ', y=' + p.y + '): expected [' + expected.join(',') + '] ±' + threshold + ', actual [' + actual.join(',') + '] → ' + (isMatch ? 'MATCH' : 'MISMATCH'))
            })

            const allMatch = matchCount === pixels.length
            if (!skipLogs) addError('Screen check result: ' + matchCount + '/' + pixels.length + ' pixel(s) matched - screen ' + (allMatch ? 'MATCHES' : 'does NOT match'))

            return allMatch
        }

        /// MACRO RUNNER
        let skipUntilAction = null
        async function runActions(actions, macro = MACRO_DUNGEON, maxRetries = MAX_RETRIES) {
            const target = gameCanvas
            target.focus()

            let skipActions = 0
            // Only a click can be repeated. This used to start as actions[0] whatever it was, so in a list
            // opening with a wait (the frontier battle loop does) the "previous click" was that very wait:
            // a failed wait re-ran itself with a fresh retry count, forever, and never reached the reload.
            let prevClickAction = null
            for (const action of actions) {
                // A requested reload is seconds away, and anything clicked meanwhile lands on a game about
                // to be thrown away. Measured: right after asking for one the macro went on into a battle
                // (Fast pass, mid room, waiting for battlefield). Park until the page goes.
                if (reloadInFlight) await new Promise(() => {})

                if (isRunningMacro != macro) return

                if (skipActions > 0) {
                    skipActions--
                    continue
                }

                const {
                    title = "",
                    actionType = actionClick
                } = action

                if (skipUntilAction) {
                    if (title == skipUntilAction) {
                        skipUntilAction = null
                    } else {
                        continue
                    }
                }

                if (actionType == actionTitle) {
                    lvlTitle = title
                    document.title = lvlTitle
                    continue
                }

                if (LOG_ACTIONS && !(action.skipLog ?? false)) {
                    if (action.title) {
                        if (action.delay) {
                            addError(action.title + "; delay: " + (action.delay ?? 0) + "ms")
                        } else {
                            addError(action.title)
                        }
                    } else if (actionType == actionDelay) {
                        addError("Sleep: " + action.delay + "ms")
                    } else if (actionType == actionClick) {
                        addError("Click: " + action.x + "," + action.y + " delay: " + (action.delay ?? 0) + "ms")
                    } else if (actionType == actionInterruptIfColor) {
                        addError("Interrupt if color: " + action.color + " at " + action.xx + "," + action.y)
                    } else if (actionType == actionInterruptIfNotColor) {
                        addError("Interrupt if color is not: " + action.color + " at " + action.xx + "," + action.y)
                    } else if (actionType == actionJump) {
                        addError("Jump to: " + action.jumpTitle)
                    } else if (actionType == actionJumpIfScreen) {
                        addError("Jump to: " + action.jumpTitle + " if screen matches")
                    } else if (actionType == actionJumpIfNotScreen) {
                        addError("Jump to: " + action.jumpTitle + " if screen does NOT match")
                    } else if (actionType == actionWaitForScreen) {
                        addError("Wait for screen: " + action.pixels.map(p => "[" + p.x + "," + p.y + "] == [" + p.color + "]").join(", "))
                    } else {
                        addError(JSON.stringify(action))
                    }
                }

                if (actionType == actionDelay) {
                    const { delay = 0 } = action
                    if (delay > 0) {
                        await sleep(delay, macro)
                    }
                } else if (actionType == actionInterruptIfColor || actionType == actionInterruptIfNotColor) {
                    const { xx = [], y = 0, color = [], threshold = COLORS_MATCH_THRESHOLD, hpLimit = null } = action
                    const CHECK_RETRIES = 10
                    // the wording of the "Stop macro if" options in the Dungeon tab
                    const hpLimitText = hpLimit == null ? null : hpLimit === 0 ? 'Titan dies' : 'HP < ' + hpLimit + '%'
                    let isOk = true
                    let titanI = 0
                    let titanX = 0
                    let testPixel = []

                    for (let attempt = 0; attempt < CHECK_RETRIES; attempt++) {
                        if (attempt > 0) {
                            await sleep(5000, macro)
                        }

                        isOk = true
                        for (let i = 0; i < xx.length; i++) {
                            let failed
                            if (hpLimitText) {
                                const patch = await readColorsAtCoords(HP_PATCH.map(([dx, dy]) =>
                                    [gameArea.width * (xx[i] + dx) * canvasScaleX, gameArea.height * (y + dy) * canvasScaleY]))
                                testPixel = patch[0]
                                failed = !patch.some(c => isHpBarFilled(c, color, threshold))
                                // the whole patch, once per titan per stop check: if it still misses on some
                                // screen, this shows where the bar actually is
                                if (failed && attempt === 0) {
                                    diagLog('hp', 'титан ' + (i + 1) + ', пятно вокруг (' + xx[i].toFixed(3) + ', ' + y + '): ' +
                                        patch.map((c, k) => '(' + HP_PATCH[k][0] + ',' + HP_PATCH[k][1] + ')[' + c + ']').join(' '), false)
                                }
                            } else {
                                ;[testPixel] = await readColorsAtCoords([
                                    [gameArea.width * xx[i] * canvasScaleX, gameArea.height * y * canvasScaleY],
                                ])
                                failed = (actionType == actionInterruptIfColor && colorsAreSame(testPixel, color, threshold)) ||
                                    (actionType == actionInterruptIfNotColor && !colorsAreSame(testPixel, color, threshold))
                            }

                            if (failed) {
                                isOk = false
                                titanI = i
                                titanX = xx[i]
                                // "HP check failed for 5 titans" read like a breakdown; it is the stop
                                // setting doing its job, so say which titan and against what
                                addError(hpLimitText
                                    ? 'Титан ' + (i + 1) + ': здоровье ниже порога «' + hpLimitText + '», зелёного на полоске нет (в точке [' + testPixel + ']), попытка ' + (attempt + 1) + ' из ' + CHECK_RETRIES + ', следующая через 5 с'
                                    : 'Check failed at ' + xx[i] + ',' + y + ' [' + testPixel + '], attempt ' + (attempt + 1) + ' of ' + CHECK_RETRIES)
                                break
                            }
                        }

                        if (isOk) {
                            break
                        }
                    }

                    if (!isOk) {
                        const error = hpLimitText
                            ? lvlTitle + ': у титана ' + (titanI + 1) + ' здоровье ниже порога «' + hpLimitText + '» (цвет полоски [' + testPixel + '] в точке ' + titanX.toFixed(3) + ', ' + y + ').\n' +
                              'Макрос остановлен намеренно - так работает настройка «Stop macro if» во вкладке Dungeon. ' +
                              'Если останавливаться не нужно, выбери там «Titan dies» или «Never».'
                            : lvlTitle + ": " + (titanI + 1) + " titan's HP is tooo low [" + testPixel[0] + "," + testPixel[1] + "," + testPixel[2] + "] at (" + titanX + "," + y + ")"
                        addError(error)
                        diagLog('stop', error.replace('\n', ' '), false)
                        if (isRunningMacro == macro) {
                            setActivated(dailyButton, false, BUTTON_TEXT_STOP_CUSTOM, BUTTON_TEXT_RUN_CUSTOM)
                            isRunningMacro = null
                            await releaseWakeLock()

                            localStorage.setItem(LAST_MACRO_KEY, null)
                            // a deliberate HP stop always explains itself: the first battle plus ten 5s
                            // retries ends at ~56s, just under the one-minute floor for the results
                            // popup, so the macro used to stop without a word
                            if (hpLimitText || ranLongEnoughForResultsPopup()) {
                                showMacroErrorPopup(`${error}\n\n${getMacroSessionSummary()}`)
                            }
                            await sendTelegramNotify(error)
                        }
                        return
                    }
                } else if (actionType == actionCustom) {
                    const clicked = await action.run()
                    if (isRunningMacro != macro) return
                    // only what the step itself names as safe to repeat - repeating some other click of
                    // its blindly on a failed wait later could do harm
                    prevClickAction = clicked && clicked.actionType == actionClick ? clicked : null
                } else if (actionType == actionJump) {
                    const { jumpTitle = title } = action
                    skipUntilAction = jumpTitle
                } else if (actionType == actionJumpIfScreen) {
                    const { pixels = [], threshold = COLORS_MATCH_THRESHOLD, jumpTitle = title } = action
                    const testPixels = await readColorsAtCoords(pixels.map(p => [gameArea.width * p.x * canvasScaleX, gameArea.height * p.y * canvasScaleY]))

                    if (pixels.every((p, i) => colorsAreSame(testPixels[i], p.color, p.threshold ?? threshold))) {
                        skipUntilAction = jumpTitle
                    } else {
                        // a 4-titan team is normal; this is debug output, so only with "Log all actions" on
                        if (LOG_ACTIONS && title == "Check if there are 5 titans") {
                            addError("not 5 titans? " + pixels.map((p, i) => "[" + testPixels[i] + "] == [" + p.color + "]").join(", "))
                        }
                    }
                } else if (actionType == actionJumpIfNotScreen) {
                    const { pixels = [], threshold = COLORS_MATCH_THRESHOLD, jumpTitle = title } = action
                    const testPixels = await readColorsAtCoords(pixels.map(p => [gameArea.width * p.x * canvasScaleX, gameArea.height * p.y * canvasScaleY]))
                    if (!pixels.every((p, i) => colorsAreSame(testPixels[i], p.color, p.threshold ?? threshold))) {
                        skipUntilAction = jumpTitle
                    } else {
                        // a 4-titan team is normal; this is debug output, so only with "Log all actions" on
                        if (LOG_ACTIONS && title == "Check if there are 5 titans") {
                            addError("not 5 titans? " + pixels.map((p, i) => "[" + testPixels[i] + "] == [" + p.color + "]").join(", "))
                        }
                    }
                } else if (actionType == actionWaitForScreen) {
                    const { pixels = [], delay = 0, threshold = COLORS_MATCH_THRESHOLD } = action
                    let retries = maxRetries
                    let maxDelay = delay
                    let testPixels = []
                    let allMatch = false
                    const describeMismatch = () => pixels.map((p, i) => "[" + testPixels[i] + "] != [" + p.color + "]").join(", ")
                    let hiddenReported = false
                    do {
                        await sleep(100, macro)
                        maxDelay -= 100
                        if (isRunningMacro != macro) return

                        // A hidden tab renders nothing: the pixels come back [0,0,0] and no screen
                        // can ever match. Wait for the tab to come back instead of reloading blind.
                        if (document.hidden) {
                            if (!hiddenReported) {
                                hiddenReported = true
                                diagLog('hidden', 'вкладка скрыта на «' + title + '», ждём возврата без перезагрузки')
                            }
                            while (document.hidden && isRunningMacro == macro) {
                                await sleep(1000, macro)
                            }
                            if (isRunningMacro != macro) return
                            maxDelay = delay
                            continue
                        }
                        testPixels = await readColorsAtCoords(pixels.map(p => [(gameArea.width * p.x) * canvasScaleX, (gameArea.height * p.y) * canvasScaleY]))
                        allMatch = pixels.every((p, i) => colorsAreSame(testPixels[i], p.color, p.threshold ?? threshold))
                        if (maxDelay <= 0) {
                            if (maxRetries == 0) {
                                addError("failed waiting " + title + " " + describeMismatch())
                                diagLog('screen', 'не дождались: ' + title + ' ' + describeMismatch(), false)
                                break
                            }
                            // =========== didn't see the required color => try to click again and wait one more time ==========
                            if (retries > 0) {
                                addError((prevClickAction ? "re-clicking" : "waiting again") + " (retries:" + retries + ") " + title + " " + describeMismatch())
                                retries--
                                maxDelay = MAX_WAIT_BEFORE_RETRY
                                if (prevClickAction) await runActions([prevClickAction], macro)
                            } else {
                                addError("skipped waiting " + lvlTitle + ": " + title + " " + describeMismatch())
                                diagLog('screen', 'пропустили ожидание: ' + lvlTitle + ' / ' + title + ' ' + describeMismatch(), false)
                                if (RELOAD_PAGE_ON_FAILURE) {
                                    reloadPage('превышено число попыток: ' + lvlTitle + ' / ' + title, 'wrong_screen')
                                    return
                                } else {
                                    showMacroErrorPopup("Wrong screen " + lvlTitle + ": " + title + " " + describeMismatch())
                                    setActivated(dailyButton, false, BUTTON_TEXT_STOP_CUSTOM, BUTTON_TEXT_RUN_CUSTOM)
                                    isRunningMacro = null
                                    await releaseWakeLock()
                                    return
                                }
                            }
                        }
                    } while (!allMatch);
                } else if (actionType == actionChooseRoom) {
                    const { x = 0, y = 0, altX = 0 } = action
                    const [leftPixel, rightPixel] = await readColorsAtCoords([
                        [gameArea.width * x * canvasScaleX, gameArea.height * y * canvasScaleY],
                        [gameArea.width * altX * canvasScaleX, gameArea.height * y * canvasScaleY],
                    ])
                    let leftCategory = getColorCategory(leftPixel)
                    let rightCategory = getColorCategory(rightPixel)

                    const priority = elementsOrder.map(x => x.id)
                    const chooseRight = priority.indexOf(rightCategory) <= priority.indexOf(leftCategory)
                    if (chooseRight) {
                        skipActions = 1
                    }
                    if (leftCategory != rightCategory) {
                        if (chooseRight) {
                            window.setActiveElements([rightCategory, leftCategory])
                        } else {
                            window.setActiveElements([leftCategory, rightCategory])
                        }
                    } else {
                        window.setActiveElements([])
                    }
                } else if (actionType == actionClick) {
                    const { x = 0, y = 0, delay = 0 } = action
                    prevClickAction = action
                    await runUnityInput(target, x, y)
                    if (delay > 0) {
                        await sleep(delay, macro)
                    }
                } else if (actionType == actionDragDrop) {
                    const { x = 0, y = 0, altX = 0, altY = 0, delay = 0 } = action
                    await runUnityDrag(target, x, y, altX, altY, 20, delay)
                }
            }
        }

        async function runUnityInput(canvas, x, y) {
            const cx = gameArea.left + x * gameArea.width
            const cy = gameArea.top + y * gameArea.height

            function fireMouse(type, buttons = 0) {
                const e = new MouseEvent(type, {
                    bubbles: true,
                    cancelable: true,
                    view: window,
                    clientX: cx,
                    clientY: cy,
                    button: 0,
                    buttons
                })
                canvas.dispatchEvent(e)
            }

            function fireTouch(type) {
                const touch = {
                    identifier: Date.now(),
                    target: canvas,
                    clientX: cx,
                    clientY: cy,
                    pageX: cx,
                    pageY: cy,
                    screenX: cx,
                    screenY: cy
                }
                const e = new Event(type, {
                    bubbles: true,
                    cancelable: true
                })
                if (type !== 'touchend') {
                    e.touches = [touch]
                    e.targetTouches = [touch]
                } else {
                    e.touches = []
                    e.targetTouches = []
                }
                e.changedTouches = [touch]
                canvas.dispatchEvent(e)
            }

            fireMouse('mousedown', 1)
            fireTouch('touchstart')
            await sleep(30)
            fireMouse('mouseup', 0)
            fireMouse('click', 0)
            fireTouch('touchend')
        }

        async function runUnityDrag(canvas, x, y, altX, altY, steps = 20, duration = 300) {
            const startX = gameArea.left + x * gameArea.width
            const startY = gameArea.top + y * gameArea.height
            const endX = gameArea.left + altX * gameArea.width
            const endY = gameArea.top + altY * gameArea.height
            const touchId = Date.now()

            function fireMouse(type, cx, cy, buttons = 0, button = 0) {
                canvas.dispatchEvent(new MouseEvent(type, {
                    bubbles: true,
                    cancelable: true,
                    view: window,
                    clientX: cx,
                    clientY: cy,
                    button: button,
                    buttons
                }))
            }

            function fireTouch(type, cx, cy) {
                const touch = {
                    identifier: touchId,
                    target: canvas,
                    clientX: cx,
                    clientY: cy,
                    pageX: cx,
                    pageY: cy,
                    screenX: cx,
                    screenY: cy
                }

                const e = new Event(type, {
                    bubbles: true,
                    cancelable: true
                })

                if (type !== 'touchend') {
                    e.touches = [touch]
                    e.targetTouches = [touch]
                } else {
                    e.touches = []
                    e.targetTouches = []
                }
                e.changedTouches = [touch]
                canvas.dispatchEvent(e)
            }

            fireMouse('mousedown', startX, startY, 1)
            fireTouch('touchstart', startX, startY)

            await sleep(16)
            for (let i = 1; i <= steps; i++) {
                const t = i / steps
                const cx = startX + (endX - startX) * t
                const cy = startY + (endY - startY) * t
                fireMouse('mousemove', cx, cy, 1, -1)
                fireTouch('touchmove', cx, cy)
                await sleep(duration / steps)
            }
            await sleep(700)
            fireMouse('mouseup', endX, endY, 0)
            fireTouch('touchend', endX, endY)
        }

        window.clicks = new Array()

        async function logMouse(e) {
            const gameX = e.clientX - gameArea.x
            const gameY = e.clientY - gameArea.y

            if (isRecordingClicks) {
                const x = Number((gameX / gameArea.width).toFixed(6))
                const y = Number((gameY / gameArea.height).toFixed(6))
                recordedClicks.push({ x, y, time: Date.now() })
                return
            }

            await sleep(1000)

            const [pixel] = await readColorsAtCoords([[gameX * canvasScaleX, gameY * canvasScaleY]])
            const r = pixel[0]
            const g = pixel[1]
            const b = pixel[2]
            const x = Number((gameX / gameArea.width).toFixed(6))
            const y = Number((gameY / gameArea.height).toFixed(6))
            const clickObj = {
                x: x,
                y: y,
                color: [r,g,b],
            }

            addError(JSON.stringify(clickObj))
        }

        function buildRepeatClickActions(clicks, repeatDelay) {
            return clicks.map((click, i) => {
                const isLast = i === clicks.length - 1
                // delays between clicks are the recorded ones; the gap after the
                // last click (before repeating the sequence) uses the entered delay
                const delay = isLast ? repeatDelay : (clicks[i + 1].time - click.time)
                return { x: click.x, y: click.y, delay: delay, actionType: actionClick, title: "Repeating click" }
            })
        }

        async function runRepeatClickMacro(clicks, repeats, delay) {
            if (isRunningMacro != null || clicks.length == 0) {
                return
            }
            isRunningMacro = MACRO_REPEAT_CLICK
            startMacroSession(false)
            setActivated(repeatClickButton, true, BUTTON_TEXT_STOP_REPEAT_CLICK, BUTTON_TEXT_RUN_REPEAT_CLICK)
            await enableWakeLock()

            const actions = buildRepeatClickActions(clicks, delay)

            for (let i = 0; i < repeats; i++) {
                if (isRunningMacro != MACRO_REPEAT_CLICK) break
                await runActions(actions, MACRO_REPEAT_CLICK)
            }

            if (isRunningMacro == MACRO_REPEAT_CLICK) {
                isRunningMacro = null
                await releaseWakeLock()
            }
            setActivated(repeatClickButton, false, BUTTON_TEXT_STOP_REPEAT_CLICK, BUTTON_TEXT_RUN_REPEAT_CLICK)
            setActivated(dailyButton, false, BUTTON_TEXT_STOP_CUSTOM, BUTTON_TEXT_RUN_CUSTOM)
        }

        // ======== daily floor counter (feeds the Telegram progress notify) ========
        const DAILY_FLOOR_COUNT_KEY = 'daily_floor_count'
        const DAILY_FLOOR_DATE_KEY = 'daily_floor_date'
        const DAILY_FLOOR_START_TIME_KEY = 'daily_floor_start_time' // когда начался отсчёт текущих суток (мс)
        const DAILY_FLOOR_LAST_NOTIFY_TIME_KEY = 'daily_floor_last_notify_time' // когда было последнее уведомление о N этажах (мс)

        function getDailyGameDate() {
            const now = new Date()

            if (now.getHours() < 5) {
                now.setDate(now.getDate() - 1)
            }

            return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
        }

        function addDailyFloor() {
            const currentDay = getDailyGameDate()
            const savedDay = localStorage.getItem(DAILY_FLOOR_DATE_KEY)
            const dayChanged = savedDay !== currentDay
            // важно: ключи времени могли ни разу не создаться (например, если сутки
            // не менялись с момента добавления этой фичи) — тогда инициализируем их
            // отдельно, а не только при смене дня
            const timersMissing =
                !localStorage.getItem(DAILY_FLOOR_START_TIME_KEY) ||
                !localStorage.getItem(DAILY_FLOOR_LAST_NOTIFY_TIME_KEY)

            if (dayChanged) {
                localStorage.setItem(DAILY_FLOOR_DATE_KEY, currentDay)
                localStorage.setItem(DAILY_FLOOR_COUNT_KEY, '0')
            }

            if (dayChanged || timersMissing) {
                const now = String(Date.now())
                localStorage.setItem(DAILY_FLOOR_START_TIME_KEY, now)
                localStorage.setItem(DAILY_FLOOR_LAST_NOTIFY_TIME_KEY, now)
            }

            const count = Number(localStorage.getItem(DAILY_FLOOR_COUNT_KEY) || '0') + 1
            localStorage.setItem(DAILY_FLOOR_COUNT_KEY, String(count))

            return count
        }

        function formatTelegramDuration(ms) {
            const totalSeconds = Math.max(0, Math.round(ms / 1000))
            const hours = Math.floor(totalSeconds / 3600)
            const minutes = Math.floor((totalSeconds % 3600) / 60)
            const seconds = totalSeconds % 60

            const parts = []
            if (hours > 0) parts.push(`${hours}ч`)
            if (hours > 0 || minutes > 0) parts.push(`${minutes}м`)
            parts.push(`${seconds}с`)

            return parts.join(' ')
        }

        let fromHomePage = false
        // Dungeon MACRO
        async function runDungeonMacro(isResume = false) {
            if (isRunningMacro == MACRO_DUNGEON) {
                const summary = getMacroSessionSummary()
                isRunningMacro = null
                setActivated(dailyButton, false, BUTTON_TEXT_STOP_CUSTOM, BUTTON_TEXT_RUN_CUSTOM)
                await releaseWakeLock()
                if (ranLongEnoughForResultsPopup()) {
                    showMacroErrorPopup(`Stopped: ${MACRO_DUNGEON}\n\n${summary}`)
                }
                await sendTelegramNotify(`⏹ Скрипт остановлен\nВремя: ${formatNowForTelegram()}`)
                return
            }
            localStorage.setItem(LAST_MACRO_KEY, MACRO_DUNGEON)

            setActivated(dailyButton, true, BUTTON_TEXT_STOP_MACRO + MACRO_DUNGEON, BUTTON_TEXT_RUN_CUSTOM)
            isRunningMacro = MACRO_DUNGEON
            startMacroSession(isResume)
            await enableWakeLock()

            // load settings
            const floors = MAX_FLOORS
            delayFactor = parseFloat(document.getElementById('delayFactor').value) || 1.0
            const hpLimit = parseInt(document.getElementById('stopHPLimit').value, 10) || 0
            localStorage.setItem("delayFactor", delayFactor)
            localStorage.setItem("maxFloors", floors)
            localStorage.setItem("stopHPLimit", hpLimit)

            // init coordinate system
            refreshGameGeometry()

            // utils
            function delay(msec) {
                return {delay: Math.round(msec * delayFactor), actionType: actionDelay}
            }
            function title(title) {
                return {actionType: actionTitle, title: title}
            }
            function getPointInRange(min, max, percent) {
                const t = percent / 100
                return min + (max - min) * t
            }


            // titans hp control points (for 5 and 4 titans)
            const titansHp5Points = [[0.316481, 0.368048], [0.39636, 0.446916], [0.4752275, 0.527806], [0.555106, 0.608696], [0.634985, 0.688574]]
            const titansHp4Points = [[0.354745, 0.406829], [0.434606, 0.48669], [0.514468, 0.565972], [0.59375, 0.645833]]
            let titansHP5 = [0,0,0,0,0]
            let titansHP4 = [0,0,0,0]
            if (hpLimit < 100) {
                for (let i = 0; i<5; i++) {
                    titansHP5[i] = getPointInRange(titansHp5Points[i][0], titansHp5Points[i][1], hpLimit)
                    if (i < 4) {
                        titansHP4[i] = getPointInRange(titansHp4Points[i][0], titansHp4Points[i][1], hpLimit)
                    }
                }
            }

            let delayAfterCheckHPTitle = "Delay after checking titans HP"
            const delayAfterCheckHP = {actionType: actionDelay, delay: 0, title: delayAfterCheckHPTitle}
            const skipCheckHP = {actionType: actionJump, jumpTitle: delayAfterCheckHPTitle}
            let checkHP5 = skipCheckHP
            let checkHP4 = skipCheckHP
            const check5TitansHpTitle = "Check 5 titans HP"
            if (titansHP5[0] > 0) {
                checkHP5 = {xx: titansHP5, y: 0.461, color: [56,199,28], actionType: actionInterruptIfNotColor, title: check5TitansHpTitle, threshold: 20, hpLimit}
                checkHP4 = {xx: titansHP4, y: 0.461, color: [56,199,28], actionType: actionInterruptIfNotColor, title: "Check 4 titans HP", threshold: 20, hpLimit}
            }

            let checkIf5Titans = {pixels: popupBattleResult5Titans, actionType: actionJumpIfScreen, title: "Check if there are 5 titans", threshold: 20, jumpTitle: check5TitansHpTitle}

            // ======= dungeon battles limit (100 battles/day counter) =======
            let dungeonCounterLogged = false
            let lastCounterRead = null

            async function stopDungeonOnLimit(res) {
                if (isRunningMacro != MACRO_DUNGEON) return
                const message = 'Достигнут лимит боёв в подземелье (счётчик на 0). Прохождение остановлено.'
                const meta = res
                    ? 'left=' + res.leftDigits + ' right=' + res.rightDigits +
                      (res.bestIoU != null ? ' iou=' + res.bestIoU.toFixed(2) : '') +
                      ' bg=[' + res.bg.join(',') + '] thresh=' + res.thresh
                    : ''
                addError(message)
                diagLog('stop', message + (meta ? ' | ' + meta : ''), false)
                const summary = getMacroSessionSummary()
                skipUntilAction = null
                setActivated(dailyButton, false, BUTTON_TEXT_STOP_CUSTOM, BUTTON_TEXT_RUN_CUSTOM)
                isRunningMacro = null
                await releaseWakeLock()
                localStorage.setItem(LAST_MACRO_KEY, null)
                showMacroErrorPopup(`${message}\n\n${summary}`)
                await sendTelegramNotify(`🛑 ${message}\nВремя: ${formatNowForTelegram()}\n${summary}`)
            }

            async function stopIfDungeonLimitReached() {
                if (isRunningMacro != MACRO_DUNGEON || reloadInFlight || document.hidden) return false
                const first = await readDungeonBattlesCounter()
                lastCounterRead = first
                if (!first) return false
                if (!first.isZero) {
                    if (!dungeonCounterLogged) {
                        dungeonCounterLogged = true
                        diagLog('dungeon', 'счётчик боёв подземелья найден (остались бои, цифр: ' +
                            first.leftDigits + '/' + first.rightDigits + ')', false)
                    }
                    return false
                }
                // Confirm on a second fresh frame so a transition/animation frame cannot cause a false stop
                await sleep(250, MACRO_DUNGEON)
                if (isRunningMacro != MACRO_DUNGEON || reloadInFlight || document.hidden) return false
                const second = await readDungeonBattlesCounter()
                lastCounterRead = second
                if (!second || !second.isZero) return false
                await stopDungeonOnLimit(second)
                return true
            }

            const checkBattlesCounter = {
                actionType: actionCustom,
                title: "Checking dungeon battles counter",
                skipLog: true,
                run: async () => {
                    lastCounterRead = null
                    await stopIfDungeonLimitReached()
                    return null
                }
            }

            // ======= dungeon gates =======
            const gateRight = {x: 0.691268, y: 0.5, delay: DELAY_AFTER_GATE_CLICKED, actionType: actionClick, title: "Clicking on right gate"}
            const gateMid = {x: 0.500, y: 0.5, delay: DELAY_AFTER_GATE_CLICKED, actionType: actionClick, title: "Clicking on mid gate"}
            const gateLeft = {x: 0.312, y: 0.5, delay: DELAY_AFTER_GATE_CLICKED, actionType: actionClick, title: "Clicking on left gate"}
            const fastRightClick = {x: 0.995370, y: 0.389100, actionType: actionClick, title: "Fast pass", delay: 100}
            const fastLeftClick = {x: 0.005370, y: 0.389100, actionType: actionClick, title: "Fast pass", delay: 100}

            // Wait for the level's gate scene and click its gate, OR yield straight to chooseRoom if a
            // room popup is already open. Measured: after Fast pass ended (or right after its early jump
            // to the level), the game auto-opened the one- or two-room popup over the level scene; the old
            // actionWaitForScreen only watched levelPixels, re-clicked the screen edge three times against
            // the open popup, and reloaded on wrong_screen.
            // Optional altExit ({pixels, jumpTitle}) lets first-floor lvl234/lvl789 recovery hand off to
            // lvl(5)/lvl(0) even when the end-of-floor scene appears after EXTRA_WALK_DELAY_FIRST_FLOOR.
            function openGate(levelPixels, gateClick, levelName, waitTitle, fastClick = null, altExit = null) {
                return {actionType: actionCustom, title: waitTitle, run: async () => {
                    lvlTitle = levelName
                    let retries = MAX_RETRIES
                    let deadline = Date.now() + DELAY_CHECK_CYCLE
                    let hiddenReported = false
                    while (isRunningMacro == MACRO_DUNGEON) {
                        if (document.hidden) {
                            if (!hiddenReported) {
                                hiddenReported = true
                                diagLog('hidden', 'вкладка скрыта на «' + waitTitle + '», ждём возврата без перезагрузки')
                            }
                            while (document.hidden && isRunningMacro == MACRO_DUNGEON) {
                                await sleep(1000, MACRO_DUNGEON)
                            }
                            if (isRunningMacro != MACRO_DUNGEON) return null
                            deadline = Date.now() + DELAY_CHECK_CYCLE
                            continue
                        }
                        if (altExit && await screenMatches(altExit.pixels, 15)) {
                            skipUntilAction = altExit.jumpTitle
                            return null
                        }
                        if (await screenMatches(popupTwoRoomsSelection, 20) || await screenMatches(popupOneRoomSelection, 20)) {
                            return null
                        }
                        if (await screenMatches(levelPixels, 15)) {
                            if (await stopIfDungeonLimitReached()) return null
                            await runActions([gateClick], MACRO_DUNGEON, 0)
                            return gateClick
                        }
                        if (Date.now() >= deadline) {
                            const details = await describeScreen(levelPixels, 15)
                            if (retries > 0) {
                                addError((fastClick ? "re-clicking" : "waiting again") + " (retries:" + retries + ") " + waitTitle + " " + details)
                                retries--
                                deadline = Date.now() + MAX_WAIT_BEFORE_RETRY
                                if (fastClick) await runActions([fastClick], MACRO_DUNGEON, 0)
                                continue
                            }
                            addError("skipped waiting " + levelName + ": " + waitTitle + " " + details)
                            diagLog('screen', 'пропустили ожидание: ' + levelName + ' / ' + waitTitle + ' ' + details, false)
                            if (RELOAD_PAGE_ON_FAILURE) {
                                reloadPage('превышено число попыток: ' + levelName + ' / ' + waitTitle, 'wrong_screen')
                            } else {
                                showMacroErrorPopup("Wrong screen " + levelName + ": " + waitTitle + " " + details)
                                setActivated(dailyButton, false, BUTTON_TEXT_STOP_CUSTOM, BUTTON_TEXT_RUN_CUSTOM)
                                isRunningMacro = null
                                await releaseWakeLock()
                            }
                            return null
                        }
                        await sleep(100, MACRO_DUNGEON)
                    }
                    return null
                }}
            }

            // ======= dungeon elemental rooms =======
            const roomSelectionTitle = "Waiting for room selection popup"

            const roomMid = {x: 0.5, y: 0.795, delay: DELAY_AFTER_ROOM_CLICKED, actionType: actionClick, title: "Clicking on mid room"}

            //  ======= usage: checkRoomColors, roomLeft, roomRight =======
            const checkRoomColors = {x: 0.31496881496881496, y: 0.6560364464692483, altX: 0.6891891891891891, delay: DELAY_CHECK_CYCLE, actionType: actionChooseRoom, title: "Choosing a correct room"}
            const roomLeft = {x: 0.3076, y: 0.8, delay: DELAY_AFTER_ROOM_CLICKED, actionType: actionClick, title: "Clicking on left room"}
            const roomRight = {x: 0.6833, y: 0.8, delay: DELAY_AFTER_ROOM_CLICKED, actionType: actionClick, title: "Clicking on right room"}

            // Pick and click only the higher-priority room on a two-room popup, and hand back that exact
            // click so a failed battlefield wait repeats the chosen room. The old sequence ran
            // [checkRoomColors, roomLeft, roomRight] and always returned roomRight: when left won, it
            // immediately clicked roomRight too (DELAY_AFTER_ROOM_CLICKED defaults to 0) and retried right.
            async function clickPreferredRoom() {
                const [leftPixel, rightPixel] = await readColorsAtCoords([
                    [gameArea.width * checkRoomColors.x * canvasScaleX, gameArea.height * checkRoomColors.y * canvasScaleY],
                    [gameArea.width * checkRoomColors.altX * canvasScaleX, gameArea.height * checkRoomColors.y * canvasScaleY],
                ])
                const leftCategory = getColorCategory(leftPixel)
                const rightCategory = getColorCategory(rightPixel)
                const priority = elementsOrder.map(x => x.id)
                const chooseRight = priority.indexOf(rightCategory) <= priority.indexOf(leftCategory)
                if (leftCategory != rightCategory) {
                    window.setActiveElements(chooseRight ? [rightCategory, leftCategory] : [leftCategory, rightCategory])
                } else {
                    window.setActiveElements([])
                }
                const chosen = chooseRight ? roomRight : roomLeft
                await runActions([chosen], MACRO_DUNGEON, 0)
                return chosen
            }

            // Which popup a gate opens is not fixed: a level the floor plan below has down for two
            // elemental rooms sometimes offers one. Measured: after a "levels 2 to 4" fight the macro
            // waited for two rooms while the game showed one - a green button in the middle, nothing
            // where the left room would be - and the wait ran out into a reload; on the next pass the
            // very same popup matched the one-room wait at once. The left/right clicks of the two-room
            // choice also miss the single room's button entirely. So wait for either popup and act on
            // the one actually there; the gate is re-clicked on a timeout, as the old wait did.
            function chooseRoom(gateClick, levelName) {
                return {actionType: actionCustom, title: roomSelectionTitle, run: async () => {
                    lvlTitle = levelName
                    let retries = MAX_RETRIES
                    let deadline = Date.now() + DELAY_CHECK_CYCLE
                    let hiddenReported = false
                    // Act only on a popup that has settled - the same kind on two checks in a row, at the
                    // old wait's pace of one check per 100ms. The first version of this step acted on the
                    // very first matching frame, while the rooms were still sliding in: the click missed,
                    // and the battlefield wait then sat out its ten seconds before clicking the room again.
                    let lastSeen = null
                    while (isRunningMacro == MACRO_DUNGEON) {
                        await sleep(100, MACRO_DUNGEON)
                        if (isRunningMacro != MACRO_DUNGEON) return null
                        if (document.hidden) {
                            if (!hiddenReported) {
                                hiddenReported = true
                                diagLog('hidden', 'вкладка скрыта на «' + roomSelectionTitle + '», ждём возврата без перезагрузки')
                            }
                            while (document.hidden && isRunningMacro == MACRO_DUNGEON) {
                                await sleep(1000, MACRO_DUNGEON)
                            }
                            if (isRunningMacro != MACRO_DUNGEON) return null
                            deadline = Date.now() + DELAY_CHECK_CYCLE
                            lastSeen = null
                            continue
                        }
                        const seen = await screenMatches(popupTwoRoomsSelection, 20) ? 'two'
                            : await screenMatches(popupOneRoomSelection, 20) ? 'one' : null
                        if (seen && seen === lastSeen) {
                            if (seen === 'two') {
                                return await clickPreferredRoom()
                            }
                            await runActions([roomMid], MACRO_DUNGEON, 0)
                            return roomMid
                        }
                        lastSeen = seen
                        if (Date.now() >= deadline) {
                            if (retries > 0) {
                                addError("re-clicking (retries:" + retries + ") " + roomSelectionTitle)
                                retries--
                                deadline = Date.now() + MAX_WAIT_BEFORE_RETRY
                                await runActions([gateClick], MACRO_DUNGEON, 0)
                                lastSeen = null
                                continue
                            }
                            addError("skipped waiting " + levelName + ": " + roomSelectionTitle)
                            diagLog('screen', 'не дождались попапа комнат на ' + levelName +
                                ': две комнаты -> ' + await describeScreen(popupTwoRoomsSelection, 20) +
                                '; одна комната -> ' + await describeScreen(popupOneRoomSelection, 20), false)
                            if (RELOAD_PAGE_ON_FAILURE) {
                                reloadPage('превышено число попыток: ' + levelName + ' / ' + roomSelectionTitle, 'wrong_screen')
                            } else {
                                showMacroErrorPopup("Wrong screen " + levelName + ": " + roomSelectionTitle)
                                setActivated(dailyButton, false, BUTTON_TEXT_STOP_CUSTOM, BUTTON_TEXT_RUN_CUSTOM)
                                isRunningMacro = null
                                await releaseWakeLock()
                            }
                            return null
                        }
                    }
                    return null
                }}
            }
            // ======= dungeon battlefield screen =======

            const waitForBattlefield = {pixels: screenBattlefield, delay: DELAY_CHECK_CYCLE, actionType: actionWaitForScreen, title: "Waiting for battlefield scene"}
            const autoBattle = {x: 0.87214, y: 0.758542, delay: DELAY_AFTER_CLICKING_AUTOBATTLE, actionType: actionClick, title: "Clicking autobattle"}

            // ======= dungeon confirm auto-battle results screen =======
            const waitForConfirmBattle = {pixels: popupBattleResult, delay: DELAY_CHECK_CYCLE, actionType: actionWaitForScreen, title: "Waiting for battle result popup"}


            const confirmBattle = {x: 0.641372, y: 0.822323, delay: DELAY_FOR_TITANS_WALK, actionType: actionClick, title: "Clicking on confirm battle result"}

            // ======= dungeon floor finished symbol =======
            const waitForFloor1Done = {pixels: screenFloor1Final, delay: DELAY_CHECK_CYCLE, actionType: actionWaitForScreen, title: "Waiting for floor1 final scene"}
            const floor1Done = {x: 0.7297, y: 0.47836, delay: DELAY_AFTER_CLICKING_FLOOR_REWARD, actionType: actionClick, title: "Clicking on floor1 final symbol"}

            const waitForFloor2Done = {pixels: screenFloor2Final, delay: DELAY_CHECK_CYCLE, actionType: actionWaitForScreen, title: "Waiting for floor2 final scene"}
            const floor2Done = {x: 0.27755, y: 0.47836, delay: DELAY_AFTER_CLICKING_FLOOR_REWARD, actionType: actionClick, title: "Clicking on floor2 final symbol"}


            // ======= dungeon floor finished popup ========
            const waitForFloorConfirm = {pixels: popupFloorReward, delay: DELAY_CHECK_CYCLE, actionType: actionWaitForScreen, title: "Waiting for floor confirmation popup"}
            const floorConfirm = {x: 0.635, y: 0.697, delay: DELAY_AFTER_FINISHING_FLOOR, actionType: actionClick, title: "Clicking on floor confirmation popup"}


            // ======= speed up titan walk =========
            const fastRightGateTitle = "Fast right gate"
            const fastLeftGateTitle = "Fast left gate"
            // Usually the room popup opens on the way; when it does not, the titans stop in front of the
            // gates and wait for one to be clicked. The level's own scene then ends the clicking at once -
            // it used to run out all ten clicks first. Measured: the scene was up 2-5 clicks before the
            // last one, about a second lost on every such level. Not on the first three clicks: levels
            // 2-4 and 7-9 share a scene, so the one just cleared would also match, and a gate clicked
            // there is lost. Measured: a second after the confirm click the old scene was never seen,
            // and the new one came two seconds or later.
            function fastPass(x, checkTitle, levelPixels, levelName) {
                const actions = [{x, y: 0.389100, actionType: actionClick, title: "Fast pass", delay: 100}]
                for (let i=0; i<10; i++) {
                    const tickIndex = i
                    actions.push({
                        actionType: actionCustom,
                        title: checkTitle,
                        skipLog: true,
                        run: async () => {
                            // If the battle result popup was still fading out during checkBattlesCounter,
                            // check on every walk tick until the HUD appears; also re-check mid-walk in
                            // case the counter animates 1->0 slightly after returning to the hallway.
                            if (lastCounterRead == null || tickIndex === 3 || tickIndex === 6) {
                                await stopIfDungeonLimitReached()
                            }
                            return null
                        }
                    })
                    actions.push({pixels: popupOneRoomSelection, actionType: actionJumpIfScreen, threshold: 20, title: checkTitle, jumpTitle: roomSelectionTitle, skipLog: true})
                    actions.push({pixels: popupTwoRoomsSelection, actionType: actionJumpIfScreen, threshold: 20, title: checkTitle, jumpTitle: roomSelectionTitle, skipLog: true})
                    if (i >= 3) {
                        // to the level's title, right after this block: its wait passes at once, then the gate
                        actions.push({pixels: levelPixels, actionType: actionJumpIfScreen, threshold: 15, title: checkTitle, jumpTitle: levelName, skipLog: true})
                    }
                    actions.push({x, y: 0.389100, actionType: actionClick, title: "Fast pass", delay: 100, skipLog: true})
                }
                return actions
            }
            const fastRight = (levelPixels, levelName) => fastPass(0.995370, fastRightGateTitle, levelPixels, levelName)
            const fastLeft = (levelPixels, levelName) => fastPass(0.005370, fastLeftGateTitle, levelPixels, levelName)

            if (fromHomePage) {
                fromHomePage = false

                // ========== initial game screen =============
                const waitForHomeTitle = "Waiting for home screen"
                const clickOnGuildTitle = "Click on guild"

                addError(waitForHomeTitle)
                await closeHomePopups(MACRO_DUNGEON)

                await runActions([
                    {pixels: screenHome, actionType: actionWaitForScreen, delay: 30000, title: waitForHomeTitle, threshold: 20},
                    {actionType: actionDelay, delay: 2000, title: clickOnGuildTitle}
                ], MACRO_DUNGEON, 0)

                await runActions([
                    {"x":0.647452, "y":0.907678, actionType: actionClick, title: clickOnGuildTitle},
                    {pixels: screenGuild, actionType: actionWaitForScreen, delay: DELAY_AFTER_CLICKING_GUILD, title: "Waiting for guild screen"},
                    delay(2000),
                    {x: 0.241220, y: 0.480769, actionType: actionClick, delay: DELAY_AFTER_CLICKING_DUNGEON, title: "Click on dungeon"}
                ], MACRO_DUNGEON, 2)
            } else {
                let nextCheckTitle = "Checking if we're on the home screen"

                await runActions([
                    {pixels: screenHome, actionType: actionJumpIfNotScreen, threshold: 20, title: "Checking if we're on the home screen", jumpTitle: nextCheckTitle},
                    {"x":0.647452, "y":0.907678, actionType: actionClick, title: "Click on guild"},
                    {pixels: screenGuild, actionType: actionWaitForScreen, delay: DELAY_AFTER_CLICKING_GUILD, title: "Waiting for guild screen"},

                    {pixels: screenGuild, actionType: actionJumpIfNotScreen, threshold: 20, title: "Checking if we're on the guild screen", jumpTitle: nextCheckTitle},
                    delay(2000),
                    {x: 0.241220, y: 0.480769, actionType: actionClick, delay: DELAY_AFTER_CLICKING_DUNGEON, title: "Click on dungeon"},

                    {actionType: actionDelay, delay: 1, title: nextCheckTitle}
                ], MACRO_DUNGEON, 0)
            }

            const confirmBattleDelay = {actionType: actionDelay, delay: EXTRA_DELAY_BEFORE_CONFIRM_BATTLE, title: "Waiting for confirm battle"}
            const battleActions = [
                waitForBattlefield, autoBattle, waitForConfirmBattle,
                checkIf5Titans, checkHP4, skipCheckHP, checkHP5, delayAfterCheckHP,
                confirmBattleDelay, confirmBattle, checkBattlesCounter
            ]

            // ======== screen detection for the first floor =========

            function lvl(index) { return `Dungeon level ${index}` }
            const floor1 = "Dungeon floor1 (level 5 -> 6)"
            const floor2 = "Dungeon floor2 (level 0 -> 1)"
            const lvl234 = "Dungeon levels 2 to 4"
            const lvl789 = "Dungeon levels 7 to 9"

            let skipLogs = false
            let detectAttempts = 10
            let detectDumped = false
            let dungeonPopupClicks = 0
            let dungeonRewardClicks = 0
            const detectCandidates = [
                [lvl(1), screenLvl1], [lvl(0), screenLvl0], [lvl(5), screenLvl5], [lvl(6), screenLvl6],
                [floor1, screenFloor1Final], [floor2, screenFloor2Final], [lvl234, screenLvl234], [lvl789, screenLvl789]
            ]
            while (skipUntilAction == null) {
                await runActions([
                    {actionType: actionJumpIfScreen, pixels: screenLvl1, title: "Checking if we're on " + lvl(1), jumpTitle: lvl(1), skipLog: skipLogs},
                    {actionType: actionJumpIfScreen, pixels: screenLvl0, title: "Checking if we're on " + lvl(0), jumpTitle: lvl(0), skipLog: skipLogs},
                    {actionType: actionJumpIfScreen, pixels: screenLvl5, title: "Checking if we're on " + lvl(5), jumpTitle: lvl(5), skipLog: skipLogs},
                    {actionType: actionJumpIfScreen, pixels: screenLvl6, title: "Checking if we're on " + lvl(6), jumpTitle: lvl(6), skipLog: skipLogs},
                    {actionType: actionJumpIfScreen, pixels: screenFloor1Final, title: "Checking if we're on " + floor1, jumpTitle: floor1, skipLog: skipLogs},
                    {actionType: actionJumpIfScreen, pixels: screenFloor2Final, title: "Checking if we're on " + floor2, jumpTitle: floor2, skipLog: skipLogs},
                    {actionType: actionJumpIfScreen, pixels: screenLvl234, title: "Checking if we're on " + lvl234, jumpTitle: lvl234, skipLog: skipLogs},
                    {actionType: actionJumpIfScreen, pixels: screenLvl789, title: "Checking if we're on " + lvl789, jumpTitle: lvl789, skipLog: skipLogs},
                    delay(1000)
                ], MACRO_DUNGEON, 0)
                // stopped meanwhile: every runActions now returns at once, and the dump and the popup
                // check below would run out the attempts in a second and log clicks that never happen
                if (isRunningMacro != MACRO_DUNGEON) break

                // the reward window is known by its own pixels, so unlike the unknown popups below it
                // is claimed at once, and the round does not count against the attempts
                if (skipUntilAction == null && dungeonRewardClicks < MAX_DUNGEON_POPUP_CLICKS && !document.hidden &&
                    await claimRewardPopup(MACRO_DUNGEON)) {
                    dungeonRewardClicks++
                    continue
                }

                // near the end of the budget only: on the first miss this fires during ordinary
                // screen transitions (measured - the dump itself then matched 7/7), and having
                // fired it would stay quiet for the failure actually worth seeing
                if (skipUntilAction == null && !detectDumped && detectAttempts <= 3) {
                    detectDumped = true
                    diagLog('screen', 'ни один экран подземелья не распознан, разбор по точкам:')
                    for (const [name, pixels] of detectCandidates) {
                        if (isRunningMacro != MACRO_DUNGEON) break
                        diagLog('screen', name + ' -> ' + await describeScreen(pixels))
                    }
                }

                // Popups also land in the middle of the dungeon - measured: every point of every
                // candidate read as the same flat light blue. But a blind click on the close corner is
                // not safe here, the way it is on the home screen: the dungeon's own exit button sits
                // in that same corner (see leaveTowerTitle), so on a clean screen it would walk us out.
                // What separates the two: with a popup over it no candidate matches even half its
                // points, while an unrecognised but visible dungeon always has one that nearly does
                // (the measured misses were 4/5 and 7/7). Only click in the first case.
                if (skipUntilAction == null && detectAttempts <= 3 &&
                    dungeonPopupClicks < MAX_DUNGEON_POPUP_CLICKS && !document.hidden) {
                    let best = 0
                    for (const [, pixels] of detectCandidates) {
                        best = Math.max(best, await screenMatchRatio(pixels))
                    }
                    if (best < 0.5) {
                        dungeonPopupClicks++
                        diagLog('popup', 'подземелье закрыто попапом (лучшее совпадение ' + Math.round(best * 100) + '%), кликаем по крестику')
                        await runActions(
                            [{
                                x: POPUP_CLOSE_POINT.x, y: POPUP_CLOSE_POINT.y,
                                actionType: actionClick, title: 'Closing popup',
                                delay: 1500, skipLog: true
                            }],
                            MACRO_DUNGEON, 0
                        )
                        // the round is spent on the popup, not on detection
                        continue
                    }
                }

                detectAttempts --
                if (detectAttempts <= 0) {
                    if (!RELOAD_PAGE_ON_FAILURE) {
                       setActivated(dailyButton, false, BUTTON_TEXT_STOP_CUSTOM, BUTTON_TEXT_RUN_CUSTOM)
                        if (isRunningMacro == MACRO_DUNGEON) {
                            isRunningMacro = null
                            await releaseWakeLock()
                        }
                        showMacroErrorPopup("Failed to detect the current dungeon level")
                    }
                    break
                }

            }

            if (isRunningMacro == MACRO_DUNGEON && skipUntilAction != null && await stopIfDungeonLimitReached()) {
                return
            }

            const jumpIfLvl234 = {pixels: screenLvl234, actionType: actionJumpIfScreen, jumpTitle: lvl234}
            const jumpIfLvl789 = {pixels: screenLvl789, actionType: actionJumpIfScreen, jumpTitle: lvl789}
            const jumpIfLvl5 = {pixels: screenLvl5, actionType: actionJumpIfScreen, jumpTitle: lvl(5)}
            const jumpIfLvl0 = {pixels: screenLvl0, actionType: actionJumpIfScreen, jumpTitle: lvl(0)}

            const exitToLvl5 = {pixels: screenLvl5, jumpTitle: lvl(5)}
            const exitToLvl0 = {pixels: screenLvl0, jumpTitle: lvl(0)}

            if (skipUntilAction == lvl234) {
                await runActions([
                    title(lvl234), openGate(screenLvl234, gateMid, lvl234, "Waiting for lvl2/3/4", fastRightClick, exitToLvl5), chooseRoom(gateMid, lvl234), ...battleActions, delay(EXTRA_WALK_DELAY_FIRST_FLOOR),
                    jumpIfLvl234, jumpIfLvl5,
                    title(lvl234), openGate(screenLvl234, gateMid, lvl234, "Waiting for lvl2/3/4", fastRightClick, exitToLvl5), chooseRoom(gateMid, lvl234), ...battleActions, delay(EXTRA_WALK_DELAY_FIRST_FLOOR),
                    jumpIfLvl234, jumpIfLvl5,
                    title(lvl234), openGate(screenLvl234, gateMid, lvl234, "Waiting for lvl2/3/4", fastRightClick, exitToLvl5), chooseRoom(gateMid, lvl234), ...battleActions, delay(EXTRA_WALK_DELAY_FIRST_FLOOR),
                    {actionType: actionJump, jumpTitle: lvl(5)}
                ], MACRO_DUNGEON)
            } else if (skipUntilAction == lvl789) {
                await runActions([
                    title(lvl789), openGate(screenLvl789, gateMid, lvl789, "Waiting for mid gate scene", fastLeftClick, exitToLvl0), chooseRoom(gateMid, lvl789), ...battleActions, delay(EXTRA_WALK_DELAY_FIRST_FLOOR),
                    jumpIfLvl789, jumpIfLvl0,
                    title(lvl789), openGate(screenLvl789, gateMid, lvl789, "Waiting for mid gate scene", fastLeftClick, exitToLvl0), chooseRoom(gateMid, lvl789), ...battleActions, delay(EXTRA_WALK_DELAY_FIRST_FLOOR),
                    jumpIfLvl789, jumpIfLvl0,
                    title(lvl789), openGate(screenLvl789, gateMid, lvl789, "Waiting for mid gate scene", fastLeftClick, exitToLvl0), chooseRoom(gateMid, lvl789), ...battleActions, delay(EXTRA_WALK_DELAY_FIRST_FLOOR),
                    {actionType: actionJump, jumpTitle: lvl(0)}
                ], MACRO_DUNGEON)
            }

            for (let i = 0; i < floors; i++) {
                if (isRunningMacro != MACRO_DUNGEON) break
                await runActions([
                    ...fastRight(screenLvl1, lvl(1)), title(lvl(1)), openGate(screenLvl1, gateRight, lvl(1), "Waiting for right gate scene", fastRightClick), chooseRoom(gateRight, lvl(1)), title(lvl(1)), ...battleActions,
                    ...fastRight(screenLvl234, lvl(2)), title(lvl(2)), openGate(screenLvl234, gateMid, lvl(2), "Waiting for lvl2/3/4", fastRightClick), chooseRoom(gateMid, lvl(2)), title(lvl(2)), ...battleActions,
                    ...fastRight(screenLvl234, lvl(3)), title(lvl(3)), openGate(screenLvl234, gateMid, lvl(3), "Waiting for lvl2/3/4", fastRightClick), chooseRoom(gateMid, lvl(3)), title(lvl(3)), ...battleActions,
                    ...fastRight(screenLvl234, lvl(4)), title(lvl(4)), openGate(screenLvl234, gateMid, lvl(4), "Waiting for lvl2/3/4", fastRightClick), chooseRoom(gateMid, lvl(4)), title(lvl(4)), ...battleActions,
                    ...fastRight(screenLvl5, lvl(5)), title(lvl(5)), openGate(screenLvl5, gateLeft, lvl(5), "Waiting for lvl5", fastRightClick), chooseRoom(gateLeft, lvl(5)), title(lvl(5)), ...battleActions,
                    title(floor1), waitForFloor1Done, checkBattlesCounter, floor1Done, waitForFloorConfirm, floorConfirm,
                    ...fastLeft(screenLvl6, lvl(6)), title(lvl(6)), openGate(screenLvl6, gateLeft, lvl(6), "Waiting for lvl6", fastLeftClick), chooseRoom(gateLeft, lvl(6)), title(lvl(6)), ...battleActions,
                    ...fastLeft(screenLvl789, lvl(7)), title(lvl(7)), openGate(screenLvl789, gateMid, lvl(7), "Waiting for mid gate scene", fastLeftClick), chooseRoom(gateMid, lvl(7)), title(lvl(7)), ...battleActions,
                    ...fastLeft(screenLvl789, lvl(8)), title(lvl(8)), openGate(screenLvl789, gateMid, lvl(8), "Waiting for mid gate scene", fastLeftClick), chooseRoom(gateMid, lvl(8)), title(lvl(8)), ...battleActions,
                    ...fastLeft(screenLvl789, lvl(9)), title(lvl(9)), openGate(screenLvl789, gateMid, lvl(9), "Waiting for mid gate scene", fastLeftClick), chooseRoom(gateMid, lvl(9)), title(lvl(9)), ...battleActions,
                    ...fastLeft(screenLvl0, lvl(0)), title(lvl(0)), openGate(screenLvl0, gateRight, lvl(0), "Waiting for right gate scene", fastLeftClick), chooseRoom(gateRight, lvl(0)), title(lvl(0)), ...battleActions,
                    title(floor2), waitForFloor2Done, checkBattlesCounter, floor2Done, waitForFloorConfirm, floorConfirm,
                ], MACRO_DUNGEON)
                if (isRunningMacro != MACRO_DUNGEON) break

                // за один проход итерации проходятся 2 этажа (floor1 и floor2)
                for (let f = 0; f < 2; f++) {
                    const floorCount = addDailyFloor()
                    if (floorCount % TELEGRAM_NOTIFY_EVERY_N_FLOORS === 0) {
                        const now = Date.now()
                        const startTime = Number(localStorage.getItem(DAILY_FLOOR_START_TIME_KEY) || now)
                        const lastNotifyTime = Number(localStorage.getItem(DAILY_FLOOR_LAST_NOTIFY_TIME_KEY) || startTime)

                        const batchDuration = formatTelegramDuration(now - lastNotifyTime)
                        const totalDuration = formatTelegramDuration(now - startTime)

                        localStorage.setItem(DAILY_FLOOR_LAST_NOTIFY_TIME_KEY, String(now))

                        await sendTelegramNotify(
                            `🏰 Пройдено ${TELEGRAM_NOTIFY_EVERY_N_FLOORS} этажей за ${batchDuration}\n` +
                            `Всего пройдено ${floorCount} этажей за ${totalDuration}`
                        )
                    }
                }
            }

            setActivated(dailyButton, false, BUTTON_TEXT_STOP_CUSTOM, BUTTON_TEXT_RUN_CUSTOM)
            if (isRunningMacro == MACRO_DUNGEON) {
                isRunningMacro = null
                await releaseWakeLock()
            }
        }

        async function runFrontier(groups = [], attempts = 3, teams = 10, isResume = false) {
            if (isRunningMacro == MACRO_FRONTIER) {
                setActivated(dailyButton, false, BUTTON_TEXT_STOP_CUSTOM, BUTTON_TEXT_RUN_CUSTOM)
                await releaseWakeLock()
                isRunningMacro = null
                return
            }
            localStorage.setItem(LAST_MACRO_KEY, MACRO_FRONTIER)
            setActivated(dailyButton, true, BUTTON_TEXT_STOP_MACRO + MACRO_FRONTIER, BUTTON_TEXT_RUN_CUSTOM)
            isRunningMacro = MACRO_FRONTIER
            startMacroSession(isResume)
            await enableWakeLock()

            gameCanvas.focus()
            refreshGameGeometry()

            const yTeam1 = 0.175539
            const yTeam5 = 0.858066
            const teamHeight = (yTeam5 - yTeam1)/4

            function delay(ms) {
                return {actionType: actionDelay, delay: ms}
            }
            function swapRandomTeams(tMin = 0, tMax = 3) {
                const t1 = Math.floor(Math.random() * (tMax - tMin + 1)) + tMin
                const t2 = Math.floor(Math.random() * (tMax - tMin + 1)) + tMin
                if (t1 == t2) {
                    return {actionType: actionDelay, delay: 200}
                }
                const y1 = yTeam1 + teamHeight * t1
                const y2 = yTeam1 + teamHeight * t2
                return {x: 0.135417, y: y1, altX: 0.135417, altY: y2, delay: 100, actionType: actionDragDrop, title: `swap ${t1+1} with ${t2+1}`}
            }
            function scrollDown(scrollTeams = 4) {
                const y = yTeam1 + teamHeight * scrollTeams

                return {x: 0.5, y: y, altX: 0.5, altY: yTeam1, delay: 100, actionType: actionDragDrop, title: "Scroll +4 teams"}
            }
            const waitForFrontier = {pixels: screenFrontier, actionType: actionWaitForScreen, delay: 5000, title: "Waiting for frontier"}
            const clickToBattle = {x: 0.909604, y: 0.888660, delay: 200, actionType: actionClick, title: "Click to battle"}
            const waitForBattlePreparation = {pixels: screenBattlePrep, actionType: actionWaitForScreen, delay: 5000, title: "Waiting for battle prep."}
            const clickAutoBattle = {x: 0.893596, y: 0.760824, delay: 200, actionType: actionClick, title: "Click auto battle"}
            const waitForLose = {pixels: screenLose, actionType: actionWaitForScreen, delay: 60000, title: "Waiting for lose"}
            const clickContinue = {x: 0.903013, y: 0.890721, delay: 200, actionType: actionClick, title: "Click continue"}

            const clickReorderTeams = {x: 0.782407, y: 0.719899, actionType: actionClick, delay: 300, title: "Click reorder teams"}
            const waitForReorderTeams = {pixels: screenReorderTeams, actionType: actionWaitForScreen, delay: 2000, title: "Waiting for reorder teams"}
            const clickCloseReorderTeams = {x: 0.971644, y: 0.052598, actionType: actionClick, delay: 300, title: "Close reorder teams"}

            // The defeat screen differs between client builds. Up to 1.291 its green button (bottom right)
            // goes back to the frontier. From 1.292 it is "Повторить" and starts a rematch on the spot,
            // and the way back is the close button top right - so the macro got rematch after rematch and
            // never reached the team reordering. Measured with the recorder on both builds: 1.291 is back
            // on the frontier two seconds after the green button; 1.292 is in a new battle instead, and its
            // close button returns to the frontier in a second. Learn which build this is on the first
            // defeat of the page and use the right exit from then on.
            const clickCloseDefeat = {x: 0.971644, y: 0.052598, actionType: actionClick, delay: 300, title: "Close defeat screen"}
            const DEFEAT_EXIT_PROBE_MS = 5000
            let defeatExit = null // 'continue' | 'close'

            async function leaveDefeatScreen() {
                if (defeatExit === 'close') {
                    await runActions([clickCloseDefeat], MACRO_FRONTIER, 0)
                    return
                }

                await runActions([clickContinue], MACRO_FRONTIER, 0)
                if (defeatExit === 'continue') return

                const deadline = Date.now() + DEFEAT_EXIT_PROBE_MS
                while (Date.now() < deadline && isRunningMacro == MACRO_FRONTIER) {
                    await sleep(300, MACRO_FRONTIER)
                    if (await screenMatches(screenFrontier)) {
                        defeatExit = 'continue'
                        diagLog('frontier', 'экран поражения: зелёная кнопка возвращает на Frontier (клиент до 1.291) - дальше жмём её')
                        return
                    }
                }
                if (isRunningMacro != MACRO_FRONTIER) return

                // no frontier: this build started a rematch. Let it play out, then leave by the close button.
                defeatExit = 'close'
                diagLog('frontier', 'экран поражения: зелёная кнопка начала переигровку (клиент 1.292+) - дальше выходим крестиком')
                await runActions([waitForLose, delay(500), clickCloseDefeat], MACRO_FRONTIER)
            }
            const leaveDefeat = {actionType: actionCustom, run: leaveDefeatScreen, title: "Leaving defeat screen"}

            const battleLoop = [waitForBattlePreparation, delay(500), clickAutoBattle, waitForLose, delay(500), leaveDefeat, waitForFrontier, delay(500), clickToBattle]
            const clickFrontierTitle = "Click frontier"
            if (fromHomePage) {
                fromHomePage = false

                // ========== initial game screen =============
                const waitForHomeTitle = "Waiting for home screen"

                addError(waitForHomeTitle)
                await closeHomePopups(MACRO_FRONTIER)

                await runActions([
                    {pixels: screenHome, actionType: actionWaitForScreen, delay: 30000, title: waitForHomeTitle},
                    delay(2000),
                ], MACRO_FRONTIER, 0)
            }

            await runActions([
                {actionType: actionTitle, title: "Frontier"},
                {x: 0.464120, y: 0.239544, actionType: actionClick, delay: 500, title: clickFrontierTitle},
                waitForFrontier, delay(500), clickToBattle
            ], MACRO_FRONTIER)

            for(let i=0; i<10000; i++) {
                if (isRunningMacro != MACRO_FRONTIER) break
                let actions = []
                for (let i=0; i<attempts; i++) {
                    actions.push(...battleLoop)
                }
                actions.push(clickReorderTeams)
                actions.push(waitForReorderTeams)

                let topIndex = 0
                let bottomIndex = topIndex + 4
                do {
                    bottomIndex = Math.min(topIndex + 4, teams - 1)
                    for(let g=0; g<groups.length; g++) {
                        const group = groups[g]
                        const gStart = group[0] - 1
                        const gEnd = group[1] - 1
                        let start = Math.max(topIndex, gStart)
                        let end = Math.min(bottomIndex, gEnd)
                        if (start < end) {
                            actions.push(swapRandomTeams(start - topIndex, end - topIndex))
                            addError(`swapRandomTeams(${start - topIndex}, ${end - topIndex})`)
                        }
                    }
                    const scrollOffset = Math.min(4, teams - 1 - bottomIndex)
                    if (scrollOffset > 0) {
                        actions.push(scrollDown(scrollOffset))
                        addError(`scrollDown(${scrollOffset})`)
                        topIndex += scrollOffset
                    }
                } while (bottomIndex < teams - 1);

                actions.push(clickCloseReorderTeams)

                await runActions(actions, MACRO_FRONTIER)
            }

            setActivated(dailyButton, false, BUTTON_TEXT_STOP_CUSTOM, BUTTON_TEXT_RUN_CUSTOM)
            if (isRunningMacro == MACRO_FRONTIER) {
                await releaseWakeLock()
                isRunningMacro = null
            }
        }

        async function runExpeditions() {
            const clickTitle = "Click expedition"

            function clickAndStartExpAction(x, y) {
                return [
                    {x: x, y: y, delay: 0, actionType: actionClick, title: clickTitle},
                    {pixels: screenExpeditionOpened, actionType: actionJumpIfNotScreen, title: clickTitle},
                    {x: 0.587384, y: 0.774398, delay: 500, actionType: actionClick, title: "Click start"},
                    {x: 0.795718, y: 0.888466, delay: 500, actionType: actionClick, title: "Click auto heroes"},
                    {x: 0.795718, y: 0.888466, delay: 500, actionType: actionClick, title: "Click start with these hereos"},
                    {x: 0.826968, y: 0.095057, delay: 500, actionType: actionClick, title: "Click close"}
                ]
            }

            const closeValkyrieTitle = "Close valkyrie"
            let actions = [
                {actionType: actionTitle, title: "Expeditions"},
                {x: 0.29456, y: 0.309252, delay: 1000, actionType: actionClick, title: "Navigate airship"},
                {x: 0.498264, y: 0.263625, delay: 1000, actionType: actionClick, title: "Click valkyrie"},
                {pixels: screenValkyrieGift, delay: 100, actionType: actionJumpIfScreen, title: closeValkyrieTitle},
                {x: 0.502315, y: 0.745247, delay: 1000, actionType: actionClick, title: "Click valkyrie's gift"},
                {x: 0.969907, y: 0.060837, delay: 1000, actionType: actionClick, title: closeValkyrieTitle},
                {x: 0.501736, y: 0.667934, delay: 1000, actionType: actionClick, title: "Navigate expeditions"}
            ]
            for (let x = 0.9; x > 0; x -= 0.13) {
                for (let y = 0.81; y > 0.05; y -= 0.06) {
                    const act = clickAndStartExpAction(x, y)
                    actions.push(...act)
                }
            }

            const finishActions = [
                {x: 0.975694, y: 0.051965, actionType: actionClick, delay: 1000, title: clickTitle},
                {x: 0.969907, y: 0.060837, actionType: actionClick, delay: 1000, title: "Close airship"}
            ]

            actions.push(...finishActions)
            await runActions(actions, MACRO_DAILY)
        }

        async function runTower(macro = MACRO_DAILY) {
            const leaveTowerTitle = "Leave tower"
            let actions = [
                {actionType: actionTitle, title: "Tower"},
                {x: 0.683449, y: 0.309886, actionType: actionClick, delay: 1000, title: "Open tower"},
                {pixels: screenTowerChestAvailable, actionType: actionJumpIfNotScreen, title: leaveTowerTitle, threshold: 20},
                {x: 0.638889, y: 0.731939, actionType: actionClick, delay: 1000, title: "Open 33 chests for 2k emeralds"},
                {pixels: screenTowerRewardPopup, actionType: actionWaitForScreen, delay: 10000, threshold: 20},
                {x: 0.971065, y: 0.050063, actionType: actionClick, delay: 1000, title: leaveTowerTitle}
            ]
            await runActions(actions, macro, 0)
        }

        async function runHydra(macro = MACRO_DAILY) {
            let closeHydraTitle = "Close castle ruins"
            let actions = [
                {actionType: actionTitle, title: "Hydra"},
                {x: 0.333333, y: 0.908112, actionType: actionClick, delay: 2000, title: "Click guild"},
                {x: 0.553241, y: 0.240177, actionType: actionClick, delay: 2000, title: "Click elemental cradle"},
                {x: 0.771991, y: 0.366920, actionType: actionClick, delay: 2000, title: "Click castle ruins"},
                {x: 0.976273, y: 0.500000, actionType: actionClick, delay: 2000, title: "Scroll to fairies"},
                {pixels: screenHydraNoMoreFairies, actionType: actionJumpIfScreen, title: closeHydraTitle},
                {x: 0.748843, y: 0.844740, actionType: actionClick, delay: 500, title: "Give horn to fairies"},
                {pixels: screenHydraNoMoreFairies, actionType: actionJumpIfScreen, title: closeHydraTitle},
                {x: 0.748843, y: 0.844740, actionType: actionClick, delay: 500, title: "Give horn to fairies"},
                {pixels: screenHydraNoMoreFairies, actionType: actionJumpIfScreen, title: closeHydraTitle},
                {x: 0.748843, y: 0.844740, actionType: actionClick, delay: 500, title: "Give horn to fairies"},
                {x: 0.970486, y: 0.061470, actionType: actionClick, delay: 1000, title: closeHydraTitle},
                {x: 0.970486, y: 0.061470, actionType: actionClick, delay: 1000, title: "Close elemental cradle"},
                {x: 0.970486, y: 0.061470, actionType: actionClick, delay: 1000, title: "Close guild"},

//                {"x":0.225694,"y":0.312421,"color":[255,62,41], title: "check if head has hp"},
  //              {"x":0.896991,"y":0.897972, title: "auto fight hydra"},
    //            {"x":0.501157,"y":0.892902, title: "confirm fight hydra"},
            ]
            await runActions(actions, macro)
        }

        async function runCamps(macro = MACRO_DAILY) {
            const titleLeaveRealm = "Leave realm"
            const titleAttackCamp = "Attack camp sword"
            const titleAttackCampBut = "Attack camp button"
            const titleStartBattle = "Start battle"
            const campActions = [
                {x: 0.877894, y: 0.753485, actionType: actionClick, delay: 1000, title: "Search icon"},
                {x: 0.768519, y: 0.207858, actionType: actionClick, delay: 1000, title: "Camps icon"},
                {x: 0.853588, y: 0.903676, actionType: actionClick, delay: 1000, title: "Search camp"},
                {pixels: screenCampAttackButton, actionType: actionWaitForScreen, delay: 5000, title: "Waiting for camp"},

                {pixels: screenCampAttackButton, actionType: actionJumpIfNotScreen, title: titleAttackCampBut}, // check if there is white Attack button with swords
                {x: 0.657986, y: 0.490494, actionType: actionClick, delay: 1000, title: titleAttackCamp},
                {pixels: screenCampBattleTransition, actionType: actionJumpIfNotScreen, title: titleStartBattle, treshold: 1},

                {pixels: screenCampPopupAttackButton, actionType: actionJumpIfNotScreen, title: titleLeaveRealm}, // check if there is green Attack button in popup
                {x: 0.460648, y: 0.756654, actionType: actionClick, delay: 1000, title: titleAttackCamp},

                {x: 0.886574, y: 0.894804, actionType: actionClick, delay: 5000, title: titleStartBattle},
                {pixels: screenCampBattleEnd, actionType: actionWaitForScreen, delay: 60000, title: "Waiting until battle ends...", threshold: 30},
                {actionType: actionDelay, delay: 500},
                {x: 0.914931, y: 0.893536, actionType: actionClick, delay: 5000, title: "Confirm battle"}
            ]

            let actions = [
                {actionType: actionTitle, title: "Camps"},
                {x: 0.17419, y: 0.903676, delay: 3000, actionType: actionClick, title: "Navigate realm"}
            ]

            for (let i=0; i<10; i++) {
                actions.push(...campActions)
            }

            const leaveRealm = [
                {pixels: screenCampSearchClosed, actionType: actionJumpIfNotScreen, title: titleLeaveRealm},
                {x: 0.969907, y: 0.051331, actionType: actionClick, delay: 2000, title: "Close search"},
                {x: 0.046296, y: 0.897972, actionType: actionClick, delay: 2000, title: titleLeaveRealm}
            ]
            actions.push(...leaveRealm)

            await runActions(actions, macro, 0)
        }

        async function runHeroicChest(macro = MACRO_DAILY) {
            const gotoNextActionTitle = "Collect next reward"
            const gotoNextChestTitle = "Next chest"
            // heroic chests
            await runActions([
                {actionType: actionTitle, title: "Chest"},
                //{x: 0.523148, y: 0.797845, actionType: actionJumpIfNotScreen, color: [196,41,42], title: gotoNextActionTitle},
                {x: 0.480324, y: 0.711027, actionType: actionClick, delay: 1000, title: "Navigate heroic chest"},

                // chest for ad
                {x: 0.730000, y: 0.690000, actionType: actionClick, delay: 2000, title: "Open chest for AD"},
                {x: 0.730000, y: 0.690000, actionType: actionClick, delay: 2000, title: "Skip chest animation"},
                {pixels: screenChestRewardPopup, actionType: actionJumpIfNotScreen, title: gotoNextChestTitle},
                {x: 0.968750, y: 0.054499, actionType: actionClick, delay: 1000, title: "Close chest"},

                {delay: 100, actionType: actionDelay, title: gotoNextChestTitle},
                {pixels: screenFreeChestAvailable, actionType: actionJumpIfScreen, title: gotoNextChestTitle, threshold: 30}, // check if chest is free
                {x: 0.380000, y: 0.860000, actionType: actionClick, delay: 2000, title: "Open free chest"},
                {x: 0.730000, y: 0.690000, actionType: actionClick, delay: 2000, title: "Skip chest animation"},
                {pixels: screenChestRewardPopup, actionType: actionJumpIfNotScreen, title: gotoNextChestTitle},
                {x: 0.968750, y: 0.054499, actionType: actionClick, delay: 1000, title: "Close chest"},

                {delay: 100, actionType: actionDelay, title: gotoNextChestTitle},
                {x: 0.968750, y: 0.054499, actionType: actionClick, delay: 2000, title: "Close heroic chests"},
                {delay: 100, actionType: actionDelay, title: gotoNextActionTitle}
            ], macro)
        }

        async function runRewards(macro = MACRO_DAILY) {
            await runActions([
                {actionType: actionTitle, title: "Rewards"},
                // collect free energy from shop
                {x: 0.939815, y: 0.053232, delay: 1000, actionType: actionClick, title: "Navigate emeralds"},
                {x: 0.055, y: 0.10, delay: 500, actionType: actionClick, title: "Click 1"},
                {x: 0.158565, y: 0.885932, delay: 500, actionType: actionClick, title: "Gain 1"},
                {x: 0.055, y: 0.25, delay: 500, actionType: actionClick, title: "Click 2"},
                {x: 0.153356, y: 0.878327, delay: 500, actionType: actionClick, title: "Gain 2"},
                {x: 0.055, y: 0.40, delay: 500, actionType: actionClick, title: "Click 3"},
                {x: 0.149884, y: 0.619772, delay: 500, actionType: actionClick, title: "Gain 3"},
                {x: 0.055, y: 0.55, delay: 500, actionType: actionClick, title: "Click 4"},
                {x: 0.917824, y: 0.233207, delay: 500, actionType: actionClick, title: "Gain 4"},
                {x: 0.055, y: 0.7, delay: 500, actionType: actionClick, title: "Click 5"},
                {x: 0.917824, y: 0.233207, delay: 500, actionType: actionClick, title: "Gain 5"},
                {x: 0.055, y: 0.85, delay: 500, actionType: actionClick, title: "Click 6"},
                {x: 0.971065, y: 0.04943, delay: 2000, actionType: actionClick, title: "Close emeralds"},

                // daily rewards
                {x: 0.043403, y: 0.732573, actionType: actionClick, delay: 1000, title: "Open daily rewards"},
                {x: 0.939236, y: 0.882129, actionType: actionClick, delay: 200},
                {x: 0.939236, y: 0.882129, actionType: actionClick, delay: 200},
                {x: 0.939236, y: 0.882129, actionType: actionClick, delay: 200},
                {x: 0.939236, y: 0.882129, actionType: actionClick, delay: 200},
                {x: 0.939236, y: 0.882129, actionType: actionClick, delay: 200},
                {x: 0.939236, y: 0.882129, actionType: actionClick, delay: 200},
                {x: 0.971065, y: 0.048162, actionType: actionClick, delay: 2000, title: "Close rewards"},

            ], macro)
        }

        async function runDailyTasks(params) {
            isRunningMacro = MACRO_DAILY
            startMacroSession(false)
            setActivated(dailyButton, true, BUTTON_TEXT_STOP_MACRO + MACRO_DAILY, BUTTON_TEXT_RUN_CUSTOM)

            if (isRunningMacro && params.heroic_chest) {
                await runHeroicChest(MACRO_DAILY)
            }

            if (isRunningMacro && params.expeditions) {
                await runExpeditions(MACRO_DAILY)
            }

            if (isRunningMacro && params.tower) {
                await runTower(MACRO_DAILY)
            }

            if (isRunningMacro && params.hydra) {
                await runHydra(MACRO_DAILY)
            }

            if (isRunningMacro && params.camps) {
                await runCamps(MACRO_DAILY)
            }

            if (isRunningMacro && params.rewards) {
                await runRewards(MACRO_DAILY)
            }

            setActivated(dailyButton, false, BUTTON_TEXT_STOP_CUSTOM, BUTTON_TEXT_RUN_CUSTOM)
            if (isRunningMacro == MACRO_DAILY) {
                isRunningMacro = null
                await releaseWakeLock()

                if (params.dungeon) {
                    fromHomePage = true
                    await runDungeonMacro()
                }
            }
        }

        initUI()

        if (localStorage.getItem(REC_ON_KEY) === 'true') recStart(true)

        await startTelegramControl()

        if (localStorage.getItem(LAST_MACRO_KEY) == MACRO_FRONTIER) {
            const groups = parseFrontierGroups(localStorage.getItem(FRONTIER_GROUPS_STORAGE_KEY)) || []
            fromHomePage = true
            await runFrontier(groups, Number(localStorage.getItem(FRONTIER_ATTEMPTS_STORAGE_KEY) || 3), Number(localStorage.getItem(FRONTIER_TEAMS_STORAGE_KEY) || 10), true)
        } else if (localStorage.getItem(LAST_MACRO_KEY) == MACRO_DUNGEON) {
            fromHomePage = true
            await runDungeonMacro(true)
        }
    }
})();
