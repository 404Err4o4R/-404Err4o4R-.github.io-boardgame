const CONFIG = window.PLAY_TOGETHER_CONFIG || {};
const WORKER_URL = String(CONFIG.WORKER_URL || "").replace(/\/+$/, "");
const HTTP_BASE = WORKER_URL;
const WS_BASE = WORKER_URL.replace(/^http/, "ws");

const $ = (selector) => document.querySelector(selector);

const S = {
  socket: null,
  reconnectTimer: null,
  reconnectAttempts: 0,
  intentionalClose: false,
  room: null,
  playerId: null,
  token: null,
  nickname: "",
  role: null,
  explanation: null,
  chat: [],
  timer: null,
  selectedGame: "game1",
  filters: [],
  questions: null,
  myVote: undefined,
  g1SelectedPair: undefined
};

/* =========================
   遊戲一分類顏色
   （順序＋色值已經用 dataviz 驗證器跑過鄰接色盲對比，
   固定順序，唔會隨機跳，每個分類永遠對應返同一隻色。）
========================= */

const CATEGORY_COLORS = {
  "哲學題": "#5f76c2",
  "社交題": "#e2884a",
  "食物題": "#2f9e8f",
  "價值觀題": "#d9ab2e",
  "戀愛題": "#c46fa3",
  "情境題": "#5fa151",
  "個人愛好題": "#8272cc",
  "十八禁題": "#d16b63",
  "生活習慣題": "#b8794a",
  "殘酷二選一": "#6a4c93",
  "遊戲": "#8BC34A"
};

const CATEGORY_ORDER = Object.keys(CATEGORY_COLORS);

function categoryColor(category) {
  return CATEGORY_COLORS[category] || "#68779f";
}

function esc(value) {
  return String(value).replace(/[&<>"']/g, (c) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  }[c]));
}

function showError(text) {
  const el = $("#lobbyError");
  if (!el) return;
  el.textContent = text || "";
  el.classList.toggle("hidden", !text);
}

/*
 * 用 sessionStorage 而唔用 localStorage：
 * localStorage 係成個瀏覽器共用，如果喺同一個瀏覽器開兩個分頁測試，
 * 第二個分頁會讀到第一個玩家嘅 token，然後用佢嘅身份「重連」，
 * 結果兩個分頁變成同一個玩家。sessionStorage 每個分頁獨立，
 * 同時仍然支援喺同一個分頁 refresh 之後重連返。
 */
function saveSession() {
  if (!S.room || !S.playerId || !S.token) return;

  try {
    sessionStorage.setItem(
      "pt:" + S.room.code,
      JSON.stringify({
        playerId: S.playerId,
        token: S.token,
        nickname: S.nickname
      })
    );
  } catch {}
}

/*
 * 每部瀏覽器一個固定 clientId（localStorage），用嚟記低「被房主移出」嘅人，
 * 佢再用同一個房號入房都會被拒絕。
 */
function getClientId() {
  try {
    let id = localStorage.getItem("pt_cid");
    if (!id) {
      id = (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2, 12));
      localStorage.setItem("pt_cid", id);
    }
    return id;
  } catch {
    return null;
  }
}

function loadSession(code) {
  try {
    return JSON.parse(sessionStorage.getItem("pt:" + code) || "null");
  } catch {
    return null;
  }
}

function clearSession(code) {
  const target = code || S.room?.code;

  if (!target) return;

  try {
    sessionStorage.removeItem("pt:" + target);
  } catch {}
}

/* =========================
   題庫
========================= */

async function loadQuestions() {
  if (!HTTP_BASE) {
    throw new Error("Worker 網址未設定，請檢查 config.js。");
  }

  const [g1, g2] = await Promise.all([
    fetch(`${HTTP_BASE}/api/categories?game=game1`).then((r) => r.json()),
    fetch(`${HTTP_BASE}/api/categories?game=game2`).then((r) => r.json())
  ]);

  if (!g1.ok) throw new Error(g1.error || "載入題庫分類失敗。");
  if (!g2.ok) throw new Error(g2.error || "載入題庫分類失敗。");

  S.questions = {
    game1: { categories: g1.categories || [] },
    game2: { categories: g2.categories || [] }
  };

  renderCategories();
}

// 淨係遊戲一嘅分類有喺 CATEGORY_COLORS 度，遊戲二嘅分類會跌返去用預設嘅黃色 active 樣式。
function filterChipStyle(category, active) {
  const color = CATEGORY_COLORS[category];
  if (!color) return "";

  return active
    ? `background:${color};border-color:${color};color:#fff`
    : `border-color:${color}77;color:${color}`;
}

function renderCategories() {
  const catSection = $("#catSection");
  const roundsSection = $("#roundsSection");
  const langSection = $("#langSection");
  const g4Section = $("#g4Section");
  const g5Section = $("#g5Section");
  const g6Section = $("#g6Section");

  if (g6Section) g6Section.classList.toggle("hidden", S.selectedGame !== "game6");
  $("#g7Section")?.classList.toggle("hidden", S.selectedGame !== "game7");
  $("#g8Section")?.classList.toggle("hidden", S.selectedGame !== "game8");
  $("#g9Section")?.classList.toggle("hidden", S.selectedGame !== "game9");
  $("#g10Section")?.classList.toggle("hidden", S.selectedGame !== "game10");
  $("#g11Section")?.classList.toggle("hidden", S.selectedGame !== "game11");
  $("#g12Section")?.classList.toggle("hidden", S.selectedGame !== "game12");
  $("#g1Section")?.classList.toggle("hidden", S.selectedGame !== "game1");
  $("#g2Section")?.classList.toggle("hidden", S.selectedGame !== "game2");

  if (S.selectedGame === "game12") {
    if (catSection) catSection.style.display = "none";
    roundsSection?.classList.add("hidden");
    langSection?.classList.remove("hidden");
    g4Section?.classList.add("hidden");
    g5Section?.classList.add("hidden");
    G12UI.setup();
    return;
  }
  if (S.selectedGame === "game6" || S.selectedGame === "game7" || S.selectedGame === "game8" || S.selectedGame === "game9" || S.selectedGame === "game10" || S.selectedGame === "game11") {
    if (S.selectedGame === "game9") renderG9Preview();
    if (catSection) catSection.style.display = "none";
    if (roundsSection) roundsSection.classList.add("hidden");
    // 估價王、宮廷密函淨係得廣東話，冇語言選項
    if (langSection) langSection.classList.toggle("hidden", S.selectedGame === "game10" || S.selectedGame === "game11");
    if (g4Section) g4Section.classList.add("hidden");
    if (g5Section) g5Section.classList.add("hidden");
    return;
  }

  if (S.selectedGame === "game3") {
    if (catSection) catSection.style.display = "none";
    if (roundsSection) roundsSection.classList.remove("hidden");
    if (langSection) langSection.classList.remove("hidden");
    if (g4Section) g4Section.classList.add("hidden");
    if (g5Section) g5Section.classList.add("hidden");
    return;
  }

  if (S.selectedGame === "game4") {
    if (catSection) catSection.style.display = "none";
    if (roundsSection) roundsSection.classList.add("hidden");
    if (langSection) langSection.classList.remove("hidden");
    if (g4Section) g4Section.classList.remove("hidden");
    if (g5Section) g5Section.classList.add("hidden");
    return;
  }

  if (S.selectedGame === "game5") {
    if (catSection) catSection.style.display = "none";
    if (roundsSection) roundsSection.classList.add("hidden");
    if (langSection) langSection.classList.remove("hidden");
    if (g4Section) g4Section.classList.add("hidden");
    if (g5Section) g5Section.classList.remove("hidden");
    renderG5Rounds();
    return;
  }

  if (catSection) catSection.style.display = "";
  if (roundsSection) roundsSection.classList.add("hidden");
  if (g4Section) g4Section.classList.add("hidden");
  if (g5Section) g5Section.classList.add("hidden");

  if (langSection) {
    langSection.classList.toggle(
      "hidden",
      S.selectedGame !== "game1" && S.selectedGame !== "game2" && S.selectedGame !== "game4"
    );
  }

  if (!S.questions) return;

  const categories =
    S.selectedGame === "game1"
      ? S.questions.game1.categories
      : S.questions.game2.categories;

  S.filters = S.filters.filter((x) => categories.includes(x));

  if (!S.filters.length) {
    S.filters = [...categories];
  }

  const box = $("#catBox");

  if (!box) return;

  box.innerHTML = categories.map((category) => {
    const active = S.filters.includes(category);
    return `
      <button
        type="button"
        class="filter-chip ${active ? "active" : ""}"
        data-category="${esc(category)}"
        style="${filterChipStyle(category, active)}"
      >
        ${esc(categoryLabel(category))}
      </button>
    `;
  }).join("");

  box.querySelectorAll(".filter-chip").forEach((button) => {
    button.addEventListener("click", () => {
      button.classList.toggle("active");

      button.setAttribute(
        "style",
        filterChipStyle(
          button.dataset.category,
          button.classList.contains("active")
        )
      );

      S.filters = [...box.querySelectorAll(".filter-chip.active")]
        .map((x) => x.dataset.category);
    });
  });
}

loadQuestions().catch((error) => {
  showError(error.message);
});

/* =========================
   首頁操作
========================= */

document.querySelectorAll("[data-scroll]").forEach((button) => {
  button.addEventListener("click", () => {
    const target = document.querySelector(button.dataset.scroll);

    if (target) {
      target.scrollIntoView({
        behavior: "smooth"
      });
    }
  });
});

document.querySelectorAll("[data-tab]").forEach((tab) => {
  tab.addEventListener("click", () => {
    document.querySelectorAll(".tab")
      .forEach((x) => x.classList.remove("active"));

    document.querySelectorAll(".tab-panel")
      .forEach((x) => x.classList.remove("active"));

    tab.classList.add("active");

    const target =
      tab.dataset.tab === "create"
        ? "#createTab"
        : "#joinTab";

    document.querySelector(target)
      ?.classList.add("active");
  });
});

const ROOM_COVERS = {
  game1: `
    <div class="game-cover cover2 cover2-g1">
      <div class="gc-icon">
        <svg viewBox="-10 -0 260 220" aria-hidden="true">
    <path d="M62 86 Q120 18 178 86" fill="none" stroke="#1f2740" stroke-width="4" stroke-dasharray="2 10" stroke-linecap="round"></path>
    <path d="M120 22l7 16 16 7-16 7-7 16-7-16-16-7 16-7z" fill="#FEFEF2" stroke="#1f2740" stroke-width="3" stroke-linejoin="round"></path>

    <g stroke="#1f2740" stroke-width="3" stroke-linejoin="round">
      <path d="M14 214c0-34 18-54 44-54s44 20 44 54z" fill="#7a89ae"></path>
      <path d="M22 118a38 38 0 0 1 72-16l10 14-8 4c0 18-12 30-28 32h-12a38 38 0 0 1-34-34z" fill="#7a89ae"></path>
    </g>
    <circle cx="74" cy="112" r="4" fill="#1f2740"></circle>

    <g stroke="#1f2740" stroke-width="3" stroke-linejoin="round">
      <path d="M138 214c0-34 18-54 44-54s44 20 44 54z" fill="#1f2740"></path>
      <path d="M218 118a38 38 0 0 0-72-16l-10 14 8 4c0 18 12 30 28 32h12a38 38 0 0 0 34-34z" fill="#1f2740"></path>
    </g>
    <circle cx="166" cy="112" r="4" fill="#F2D965"></circle>
  </svg>
      </div>
      <div class="gc-label eyebrow">SAME WAVELENGTH</div>
      <div class="gc-label bottom">心有靈犀一點通</div>
    </div>
  `,
  game2: `
    <div class="game-cover cover2 cover2-g2">
      <div class="gc-icon">
        <svg viewBox="-5 -0 260 220" aria-hidden="true">
    <circle cx="45" cy="260" r="130" fill="#3FBFA8"></circle>
    <circle cx="88" cy="118" r="70" fill="#004643" stroke="#1f2740" stroke-width="3"></circle>
    <path d="M52 100q12-10 24 0" fill="none" stroke="#F0EDE5" stroke-width="6" stroke-linecap="round"></path>
    <circle cx="110" cy="98" r="8" fill="#F0EDE5"></circle>
    <path d="M58 150q22 14 44 0" fill="none" stroke="#F0EDE5" stroke-width="6" stroke-linecap="round"></path>
    <path d="M128 118c26-6 66-10 100-6a8 8 0 0 1 0 16c-34 4-74 0-100-6z" fill="#F2D965" stroke="#1f2740" stroke-width="3" stroke-linejoin="round"></path>
    <g stroke="#1f2740" stroke-width="3" stroke-linecap="round">
      <path d="M210 92l6-12"></path>
      <path d="M226 98l12-8"></path>
      <path d="M194 90l-2-12"></path>
    </g>
    <circle cx="186" cy="44" r="26" fill="#F2D965" stroke="#1f2740" stroke-width="3"></circle>
    <text x="186" y="57" text-anchor="middle" font-family="Fredoka, sans-serif" font-weight="700" font-size="34" fill="#1f2740">?</text>
  </svg>
      </div>
      <div class="gc-label eyebrow">BLUFF · GUESS RIGHT</div>
      <div class="gc-label bottom">9upper 瞎掰王</div>
    </div>
  `,
  game3: `
    <div class="game-cover cover2 cover2-g3">
      <div class="gc-icon">
        <svg viewBox="-0 -0 260 220" aria-hidden="true">
    <path d="M14 82l46-30h28v132h22v28H14v-28h28V92l-20 10z" fill="#FEFEF2" stroke="#1f2740" stroke-width="3" stroke-linejoin="round"></path>
    <path d="M180 212C112 168 104 92 140 70c18-10 34 2 40 16 6-14 22-26 40-16 36 22 28 98-40 142z" fill="#F2D9C4" stroke="#1f2740" stroke-width="3" stroke-linejoin="round"></path>
    <path d="M140 104q10-16 24-12" fill="none" stroke="#FEFEF2" stroke-width="6" stroke-linecap="round"></path>
    <path d="M226 84V22" stroke="#1f2740" stroke-width="4" stroke-linecap="round"></path>
    <path d="M228 24l28 11-28 12z" fill="#F2D965" stroke="#1f2740" stroke-width="3" stroke-linejoin="round"></path>
  </svg>
      </div>
      <div class="gc-label eyebrow">RATE FREELY · NO SCRIPT</div>
      <div class="gc-label bottom">He/She's a 10，但係……</div>
    </div>
  `,
  game4: `
    <div class="game-cover cover2 cover2-g4">
      <div class="gc-icon">
        <svg viewBox="-15 -10 260 220" aria-hidden="true">
    <g fill="#FEFEF2" stroke="#1f2740" stroke-width="3">
      <circle cx="44" cy="112" r="20"></circle>
      <path d="M12 176a32 32 0 0 1 64 0z"></path>
      <circle cx="186" cy="112" r="20"></circle>
      <path d="M154 176a32 32 0 0 1 64 0z"></path>
    </g>
    <g stroke="#1f2740" stroke-width="3">
      <circle cx="115" cy="100" r="24" fill="#FFD166"></circle>
      <path d="M77 176a38 38 0 0 1 76 0z" fill="#FFD166"></path>
    </g>
    <circle cx="132" cy="70" r="42" fill="#FEFEF2" fill-opacity=".35" stroke="#1f2740" stroke-width="9"></circle>
    <circle cx="132" cy="70" r="42" fill="none" stroke="#FFD166" stroke-width="3"></circle>
    <path d="M162 100l30 30" stroke="#1f2740" stroke-width="14" stroke-linecap="round"></path>
  </svg>
      </div>
      <div class="gc-label eyebrow">MOST LIKELY TO</div>
      <div class="gc-label bottom">誰最有可能</div>
    </div>
  `,
  game5: `
    <div class="game-cover cover2 cover2-g5">
      <div class="gc-icon">
        <svg viewBox="-15 -10 260 220" aria-hidden="true">
    <path d="M115 62C92 46 52 42 18 50v112c34-8 74-4 97 12z" fill="#FEFEF2" stroke="#1f2740" stroke-width="3" stroke-linejoin="round"></path>
    <path d="M115 62c23-16 63-20 97-12v112c-34-8-74-4-97 12z" fill="#1f2740" stroke="#1f2740" stroke-width="3" stroke-linejoin="round"></path>
    <g stroke="#1f2740" stroke-width="5" stroke-linecap="round">
      <path d="M36 80q30-4 60 6"></path>
      <path d="M36 102q30-4 60 6"></path>
      <path d="M36 124q22-3 40 2"></path>
    </g>
    <g stroke="#AFCBE3" stroke-width="5" stroke-linecap="round">
      <path d="M134 86q30-10 60-6"></path>
      <path d="M134 108q20-6 36-6"></path>
    </g>
    <circle cx="190" cy="138" r="24" fill="#F2D965" stroke="#1f2740" stroke-width="3"></circle>
    <path d="M180 150l4-12 14-14 6 6-14 14z" fill="#FEFEF2" stroke="#1f2740" stroke-width="2.5" stroke-linejoin="round"></path>
    <path d="M180 150l4-12 6 6z" fill="#1f2740"></path>
  </svg>
      </div>
      <div class="gc-label eyebrow">STORY CHAIN</div>
      <div class="gc-label bottom">故事接龍</div>
    </div>
  `,
  game6: `
    <div class="game-cover cover-g6">
      <div class="gc-icon">
        <svg viewBox="-20 -15 260 220" aria-hidden="true">
          <path d="M18 30a22 22 0 0 1 22-22h76a22 22 0 0 1 22 22v44a22 22 0 0 1-22 22H62l-26 22 6-22h-2a22 22 0 0 1-22-22z" fill="#1f2740"/>
          <path d="M82 92a22 22 0 0 1 22-22h76a22 22 0 0 1 22 22v44a22 22 0 0 1-22 22h-2l6 22-26-22h-54a22 22 0 0 1-22-22z" fill="#FEFEF2" stroke="#1f2740" stroke-width="3"/>
          <circle cx="146" cy="62" r="21" fill="#F2D965" stroke="#1f2740" stroke-width="3"/>
          <path d="M136 62l7 7 12-13" fill="none" stroke="#1f2740" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>
        </svg>
      </div>
      <div class="gc-label eyebrow">WORD SYNC</div>
      <div class="gc-label bottom">Sync 唔 Sync</div>
    </div>
  `,
  game7: `
    <div class="game-cover cover-g7">
      <div class="gc-icon">
        <svg viewBox="-20 -15 260 220" aria-hidden="true">
          <circle cx="110" cy="118" r="72" fill="#1f2740"/>
          <path d="M62 96 A52 52 0 0 1 92 64" fill="none" stroke="#FEFEF2" stroke-width="8" stroke-linecap="round" opacity=".35"/>
          <rect x="90" y="34" width="40" height="20" rx="6" fill="#FEFEF2" stroke="#1f2740" stroke-width="3"/>
          <path d="M110 34 C108 8 140 -2 160 8" fill="none" stroke="#1f2740" stroke-width="4" stroke-linecap="round"/>
          <polygon points="178.0,-48.0 184.2,-25.2 201.0,-41.8 195.0,-19.0 217.8,-25.0 201.2,-8.2 224.0,-2.0 201.2,4.2 217.8,21.0 195.0,15.0 201.0,37.8 184.2,21.2 178.0,44.0 171.8,21.2 155.0,37.8 161.0,15.0 138.2,21.0 154.8,4.2 132.0,-2.0 154.8,-8.2 138.2,-25.0 161.0,-19.0 155.0,-41.8 171.8,-25.2" fill="#F2D965" stroke="#1f2740" stroke-width="3" stroke-linejoin="round"/>
          <polygon points="186.7,-28.6 186.2,-13.3 200.7,-18.5 191.3,-6.3 206.0,-2.0 191.3,2.3 200.7,14.5 186.2,9.3 186.7,24.6 178.0,12.0 169.3,24.6 169.8,9.3 155.3,14.5 164.7,2.3 150.0,-2.0 164.7,-6.3 155.3,-18.5 169.8,-13.3 169.3,-28.6 178.0,-16.0" fill="#FEFEF2" stroke="#1f2740" stroke-width="2.5" stroke-linejoin="round"/>
          <path d="M205.0 -48.8L211.0 -59.2M230.2 -16.0L241.8 -19.1M224.8 25.0L235.2 31.0M127.3 -20.5L116.0 -24.6M155.2 -50.9L150.1 -61.8" fill="none" stroke="#1f2740" stroke-width="4" stroke-linecap="round"/>
          <text x="110" y="146" text-anchor="middle" font-family="Fredoka, sans-serif" font-weight="700" font-size="76" fill="#FFD3DD">?</text>
          <g transform="rotate(-10 12 137)">
            <rect x="-14" y="120" width="52" height="34" rx="10" fill="#FEFEF2" stroke="#1f2740" stroke-width="3"/>
            <text x="12" y="144" text-anchor="middle" font-family="Fredoka, sans-serif" font-weight="700" font-size="20" fill="#1f2740">25</text>
          </g>
          <g transform="rotate(8 212 121)">
            <rect x="186" y="104" width="52" height="34" rx="10" fill="#F2D965" stroke="#1f2740" stroke-width="3"/>
            <text x="212" y="128" text-anchor="middle" font-family="Fredoka, sans-serif" font-weight="700" font-size="20" fill="#1f2740">52</text>
          </g>
          <rect x="54" y="178" width="112" height="26" rx="13" fill="#FEFEF2" stroke="#1f2740" stroke-width="3"/>
          <text x="110" y="196" text-anchor="middle" font-family="Fredoka, sans-serif" font-weight="700" font-size="15" fill="#1f2740">37 — 68</text>
        </svg>
      </div>
      <div class="gc-label eyebrow">GUESS · DODGE · BOOM</div>
      <div class="gc-label bottom">Number Bomb 數字炸彈</div>
    </div>
  `,
  game8: `
    <div class="game-cover cover-g8">
      <div class="gc-icon">
        <svg viewBox="-20 -15 260 220" aria-hidden="true">
          <rect x="10" y="40" width="200" height="150" rx="18" fill="#3459AD" stroke="#1f2740" stroke-width="3"/>
          <path d="M35 40v150M60 40v150M85 40v150M110 40v150M135 40v150M160 40v150M185 40v150M10 65h200M10 90h200M10 115h200M10 140h200M10 165h200" stroke="#FEFEF2" stroke-opacity=".22" stroke-width="2"/>
          <circle cx="47" cy="77" r="5" fill="#FEFEF2" opacity=".8"/>
          <circle cx="197" cy="177" r="5" fill="#FEFEF2" opacity=".8"/>
          <circle cx="22" cy="177" r="5" fill="#FEFEF2" opacity=".8"/>
          <circle cx="122" cy="52" r="5" fill="#FEFEF2" opacity=".8"/>
          <path d="M28 142h128l-16 24H44z" fill="#FEFEF2" stroke="#1f2740" stroke-width="3" stroke-linejoin="round"/>
          <path d="M56 142v-20h46l14 20" fill="#C9D6F2" stroke="#1f2740" stroke-width="3" stroke-linejoin="round"/>
          <path d="M78 122V88" stroke="#1f2740" stroke-width="3.5" stroke-linecap="round"/>
          <path d="M78 88l22 9-22 8" fill="#F2D965" stroke="#1f2740" stroke-width="2.5" stroke-linejoin="round"/>
          <path d="M102 131h22" stroke="#1f2740" stroke-width="4" stroke-linecap="round"/>
          <rect x="64" y="128" width="8" height="8" rx="2" fill="#1f2740"/>
          <rect x="84" y="128" width="8" height="8" rx="2" fill="#1f2740"/>
          <polygon points="146,108 152,124 168,116 160,131 178,134 160,140 168,156 152,148 146,164 140,148 124,156 132,140 114,134 132,131 124,116 140,124" fill="#FF7A59" stroke="#1f2740" stroke-width="2.5" stroke-linejoin="round"/>
          <polygon points="146,122 149,131 157,128 152,135 160,138 152,141 156,148 149,145 146,153 143,145 136,148 140,141 132,138 140,135 135,128 143,131" fill="#F2D965"/>
          <circle cx="176" cy="78" r="26" fill="none" stroke="#F2D965" stroke-width="5"/>
          <circle cx="176" cy="78" r="9" fill="#F2D965" stroke="#1f2740" stroke-width="2.5"/>
          <path d="M176 40v18M176 98v18M138 78h18M196 78h18" stroke="#F2D965" stroke-width="5" stroke-linecap="round"/>
        </svg>
      </div>
      <div class="gc-label eyebrow">AIM · FIRE · SINK</div>
      <div class="gc-label bottom">Battleship 海戰棋</div>
    </div>
  `,
  game9: `
    <div class="game-cover cover-g9">
      <div class="gc-icon">
        <svg viewBox="0 0 260 170" aria-hidden="true">
          <path d="M14 150 A116 116 0 0 1 246 150 Z" fill="#FEFEF2" stroke="#1f2740" stroke-width="5" stroke-linejoin="round"/>
          <path d="M130 150 L178.4 44.6 A116 116 0 0 1 192.7 52.4 Z" fill="#F5B82E"/>
          <path d="M130 150 L192.7 52.4 A116 116 0 0 1 205.8 62.3 Z" fill="#F26A3D"/>
          <path d="M130 150 L205.8 62.3 A116 116 0 0 1 217.7 73.5 Z" fill="#5FA8C6"/>
          <path d="M130 150 L217.7 73.5 A116 116 0 0 1 228.1 86.2 Z" fill="#F26A3D"/>
          <path d="M130 150 L228.1 86.2 A116 116 0 0 1 236.8 100.1 Z" fill="#F5B82E"/>
          <path d="M28 150 A102 102 0 0 1 232 150" fill="none" stroke="#929fc1" stroke-width="3" stroke-dasharray="2 14" stroke-linecap="round"/>
          <path d="M130 150 L64 68" stroke="#E0284A" stroke-width="10" stroke-linecap="round"/>
          <circle cx="130" cy="150" r="20" fill="#E0284A" stroke="#1f2740" stroke-width="5"/>
          <circle cx="130" cy="150" r="7" fill="#FEFEF2" opacity=".6"/>
        </svg>
      </div>
      <div class="gc-label eyebrow">HINT · DIAL · GUESS</div>
      <div class="gc-label bottom">Mind Dial 心中有數</div>
    </div>
  `,
  game10: `
    <div class="game-cover cover-g10">
      <div class="gc-icon">
        <svg viewBox="0 0 260 220" aria-hidden="true">
          <defs>
            <pattern id="g10rwb" width="42" height="42" patternUnits="userSpaceOnUse">
              <rect width="42" height="42" fill="#FFFFFF"/>
              <rect x="0" width="14" height="42" fill="#B5303A"/>
              <rect x="21" width="14" height="42" fill="#1A47A0"/>
              <rect y="18" width="42" height="4" fill="#FFFFFF" opacity=".85"/>
            </pattern>
          </defs>
          <path d="M84 74 C84 34 156 34 156 74" fill="none" stroke="#1f2740" stroke-width="9" stroke-linecap="round"/>
          <path d="M84 74 C84 34 156 34 156 74" fill="none" stroke="#B5303A" stroke-width="4" stroke-linecap="round"/>
          <path d="M44 72 H196 L210 196 H30 Z" fill="url(#g10rwb)" stroke="#1f2740" stroke-width="5" stroke-linejoin="round"/>
          <path d="M156 70 L196 118" stroke="#1f2740" stroke-width="3" stroke-linecap="round"/>
          <g transform="rotate(14 214 150)">
            <path d="M182 112 H236 V178 H182 L170 145 Z" fill="#FEFEF2" stroke="#1f2740" stroke-width="5" stroke-linejoin="round"/>
            <circle cx="184" cy="145" r="5" fill="#F6F2EA" stroke="#1f2740" stroke-width="3"/>
            <text x="212" y="160" text-anchor="middle" font-family="Noto Serif HK, serif" font-weight="900" font-size="40" fill="#B5303A">$?</text>
          </g>
        </svg>
      </div>
      <div class="gc-stripe" aria-hidden="true"></div>
      <div class="gc-label eyebrow">GUESS · BID · WIN</div>
      <div class="gc-label bottom">Price King 估價王</div>
    </div>
  `,
  game11: `
    <div class="game-cover cover-g11">
      <img class="gc-art" src="./assets/royal-letter/back.jpg" alt="" loading="lazy">
      <div class="gc-label eyebrow">DRAW · BLUFF · DEDUCE</div>
      <div class="gc-label bottom">Royal Letter 宮廷密函</div>
    </div>
  `,
  game12: `
    <div class="game-cover cover-g12">
      <div class="gc-icon">
        <svg viewBox="0 0 260 220" aria-hidden="true">
          <g stroke="#1f2740" stroke-width="5" stroke-linejoin="round" stroke-linecap="round">
            <circle cx="130" cy="116" r="78" fill="#F8E5A1"/>
            <path d="M130 116L130 38A78 78 0 0 1 197.55 77Z M130 116L197.55 155A78 78 0 0 1 130 194Z M130 116L62.45 155A78 78 0 0 1 62.45 77Z" fill="#79639F" stroke="none"/>
            <path d="M130 38V194M62.45 77L197.55 155M197.55 77L62.45 155" fill="none"/>
            <circle cx="130" cy="116" r="78" fill="none" stroke-width="6"/>
            <circle cx="130" cy="116" r="14" fill="#FEFEF2"/>
            <path d="M115 8H145L130 31Z" fill="#F8E5A1"/>
          </g>
        </svg>
      </div>
      <div class="gc-label eyebrow">SPIN · SHARE · TELL</div>
      <div class="gc-label bottom">Spin &amp; Tell 輪到你了</div>
    </div>
  `
};

const GAME_ACCENTS = {
  game1: "#68779f",
  game2: "#004643",
  game3: "#F2795F",
  game4: "#7B57CE",
  game5: "#5c8fb0",
  game6: "#3C5A1E",
  game7: "#7A1030",
  game8: "#22408C",
  game9: "#1F6F94",
  game10: "#B5303A",
  game11: "#1F5640",
  game12: "#79639F"
};

const GAME_NAMES = {
  game1: "心有靈犀一點通",
  game2: "9upper瞎掰王",
  game3: "He/She's a 10",
  game4: "Most Likely To 邊個至似",
  game5: "故事接龍",
  game6: "Sync 唔 Sync",
  game7: "Number Bomb 數字炸彈",
  game8: "Battleship 海戰棋",
  game9: "Mind Dial 心中有數",
  game10: "Price King 估價王",
  game11: "Royal Letter 宮廷密函",
  game12: "Spin & Tell 輪到你了"
};

function renderRoomVisual() {
  const el = $("#roomVisual");
  if (el) {
    el.innerHTML = ROOM_COVERS[S.selectedGame] || ROOM_COVERS.game1;
  }

  document.documentElement.style.setProperty(
    "--game-accent",
    GAME_ACCENTS[S.selectedGame] || GAME_ACCENTS.game1
  );

  document.querySelectorAll("#coverGrid .cover-tile").forEach((tile) => {
    const on = tile.dataset.game === S.selectedGame;
    tile.classList.toggle("selected", on);
    tile.setAttribute("aria-pressed", on ? "true" : "false");
  });
}

/* =========================
   首頁封面格
   由 ROOM_COVERS 自動生成：以後加新遊戲，只要喺 ROOM_COVERS 加封面，
   首頁封面格同「X 款遊戲」數字都會自動更新。
   COVER_TILE_LABELS 揀左上角標籤嘅名同顏色；冇設定就用 GAME_NAMES 同預設深色。
========================= */
const COVER_TILE_LABELS = {
  game1: { full: "心有靈犀一點通", short: "心有靈犀", bg: "#1f2740", fg: "#F2D965" },
  game2: { full: "9upper 瞎掰王", short: "9upper", bg: "#004643", fg: "#F0EDE5" },
  game3: { full: "He/She's a 10", short: "He/She's a 10", bg: "#1f2740", fg: "#FFB59F" },
  game4: { full: "誰最有可能", short: "誰最有可能", bg: "#FFD166", fg: "#4a2f7a" },
  game5: { full: "故事接龍", short: "故事接龍", bg: "#1f2740", fg: "#AFCBE3" },
  game6: { full: "Sync 唔 Sync", short: "Sync 唔 Sync", bg: "#1f2740", fg: "#B9DD5B" },
  game7: { full: "Number Bomb 數字炸彈", short: "數字炸彈", bg: "#1f2740", fg: "#FFD3DD" },
  game8: { full: "Battleship 海戰棋", short: "海戰棋", bg: "#F2D965", fg: "#1f2740" },
  game9: { full: "Mind Dial 心中有數", short: "心中有數", bg: "#1f2740", fg: "#F5B82E" },
  game10: { full: "Price King 估價王", short: "估價王", bg: "#1f2740", fg: "#FEFEF2" },
  game11: { full: "Royal Letter 宮廷密函", short: "宮廷密函", bg: "#EFE4CC", fg: "#7A2335" },
  game12: { full: "Spin & Tell 輪到你了", short: "輪到你了", bg: "#F8E5A1", fg: "#514168" }
};
// 只喺指定地區大廳顯示嘅遊戲（用房號入房唔受限制）
const REGION_ONLY_GAMES = { game10: ["hk"], game11: ["hk"] };
function gamesForRegion() {
  const region = S.region || "hk";
  return Object.keys(ROOM_COVERS).filter((g) => !REGION_ONLY_GAMES[g] || REGION_ONLY_GAMES[g].includes(region));
}
const COVER_GRID_COLUMNS = 3;

function selectGameFromCover(game) {
  S.selectedGame = game;

  const select = $("#gameSelect");
  if (select) select.value = game;

  S.filters = [];
  renderCategories();
  renderRoomVisual();

  document.querySelector('[data-tab="create"]')?.click();

  // 手機版：封面係一行橫向滑動，揀完將嗰格滑返入畫面
  const tile = document.querySelector(`#coverGrid .cover-tile[data-game="${game}"]`);
  tile?.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "nearest" });
}

function renderCoverGrid() {
  const grid = $("#coverGrid");
  const games = gamesForRegion();

  document.querySelectorAll("[data-game-count]").forEach((el) => {
    el.textContent = String(games.length);
  });

  if (!grid) return;

  const tiles = games.map((game) => {
    const label = COVER_TILE_LABELS[game] || {};
    const full = label.full || GAME_NAMES[game] || game;
    const short = label.short || full;
    const bg = label.bg || "#1f2740";
    const fg = label.fg || "#FEFEF2";

    return `
      <button type="button" class="cover-tile" data-game="${game}" aria-pressed="false" aria-label="選擇 ${esc(full)}">
        ${ROOM_COVERS[game]}
        <span class="ct-name" style="background:${bg};color:${fg}">
          <span class="ct-full">${esc(full)}</span><span class="ct-short">${esc(short)}</span>
        </span>
      </button>
    `;
  });

  // 最後一行唔夠位就補「更多遊戲即將推出」，令格仔永遠整齊（手機版橫向滑動時會隱藏）
  const remainder = games.length % COVER_GRID_COLUMNS;
  const fillers = remainder ? COVER_GRID_COLUMNS - remainder : 0;
  for (let i = 0; i < fillers; i += 1) {
    tiles.push(`
      <div class="cover-more" aria-hidden="true">
        <span class="cm-en">MORE SOON</span>
        <span class="cm-zh">更多遊戲即將推出</span>
      </div>
    `);
  }

  grid.innerHTML = tiles.join("");

  grid.querySelectorAll(".cover-tile").forEach((tile) => {
    tile.addEventListener("click", () => selectGameFromCover(tile.dataset.game));
  });
}

renderCoverGrid();
renderRoomVisual();

document.querySelectorAll("[data-start]").forEach((button) => {
  button.addEventListener("click", () => {
    S.selectedGame = button.dataset.start;

    const select = $("#gameSelect");

    if (select) {
      select.value = S.selectedGame;
    }

    S.filters = [];

    renderCategories();
    renderRoomVisual();

    document
      .querySelector('[data-tab="create"]')
      ?.click();

    $("#room")?.scrollIntoView({
      behavior: "smooth"
    });
  });
});

$("#gameSelect")?.addEventListener("change", () => {
  S.selectedGame = $("#gameSelect").value;
  S.filters = [];
  renderCategories();
  renderRoomVisual();
});

$("#toggleCats")?.addEventListener("click", () => {
  const buttons = [
    ...document.querySelectorAll("#catBox .filter-chip")
  ];

  const allSelected =
    buttons.length > 0 &&
    buttons.every((button) =>
      button.classList.contains("active")
    );

  buttons.forEach((button) => {
    const nextActive = !allSelected;
    button.classList.toggle("active", nextActive);
    button.setAttribute(
      "style",
      filterChipStyle(button.dataset.category, nextActive)
    );
  });

  S.filters = allSelected
    ? []
    : buttons.map((button) => button.dataset.category);
});

$("#roundsBox")?.addEventListener("click", (event) => {
  const chip = event.target.closest(".rounds-chip");
  if (!chip) return;

  document
    .querySelectorAll("#roundsBox .rounds-chip")
    .forEach((el) => el.classList.remove("active"));
  chip.classList.add("active");

  const customInput = $("#roundsCustom");

  if (chip.dataset.rounds === "custom") {
    customInput?.classList.remove("hidden");
    customInput?.focus();
    S.selectedRounds = null;
  } else {
    customInput?.classList.add("hidden");
    S.selectedRounds = Number(chip.dataset.rounds) || null;
  }
});

$("#roundsCustom")?.addEventListener("input", () => {
  const box = $("#roundsCustom");
  const n = Number(box.value);
  if (n >= 2 && n <= 50) {
    S.selectedRounds = n;
    box.style.borderColor = "";
  } else {
    S.selectedRounds = null;
    box.style.borderColor = box.value ? "var(--yellow-deep)" : "";
  }
});

$("#langBox")?.addEventListener("click", (event) => {
  const chip = event.target.closest(".lang-chip");
  if (!chip) return;

  document
    .querySelectorAll("#langBox .lang-chip")
    .forEach((el) => el.classList.remove("active"));
  chip.classList.add("active");

  S.selectedLanguage = chip.dataset.lang || "yue";
  applyFormLanguage();
  updateLangHint();
});

/* =========================
   右上角地區（香港／台灣）
   只影響開房表格嘅預設語言，首頁本身唔轉語言；開房時仍然可以手動改。
   選擇會記喺 localStorage，下次打開網頁沿用。
========================= */
const REGION_LANG = { hk: "yue", tw: "zh" };
const REGION_LABEL = { hk: "香港", tw: "台灣" };

function readSavedRegion() {
  try {
    const saved = localStorage.getItem("pt_region");
    return REGION_LANG[saved] ? saved : "hk";
  } catch {
    return "hk";
  }
}

S.region = readSavedRegion();

function updateLangHint() {
  const hint = $("#langHint");
  if (!hint) return;
  const followsRegion = (S.selectedLanguage || "yue") === REGION_LANG[S.region];
  hint.textContent = followsRegion ? "預設跟隨右上角地區" : "已手動更改";
}

function applyRegion(region) {
  S.region = REGION_LANG[region] ? region : "hk";

  const label = $("#regionLabel");
  if (label) label.textContent = REGION_LABEL[S.region];

  document.querySelectorAll("#regionMenu [data-region]").forEach((item) => {
    const on = item.dataset.region === S.region;
    item.classList.toggle("active", on);
    const mark = item.querySelector("small");
    if (mark) mark.textContent = on ? "目前" : "";
  });

  S.selectedLanguage = REGION_LANG[S.region];
  renderCoverGrid();
  if (!gamesForRegion().includes(S.selectedGame)) {
    S.selectedGame = "game1";
    const select = $("#gameSelect");
    if (select) select.value = "game1";
    S.filters = [];
    renderCategories();
  }
  renderRoomVisual();
  document.querySelectorAll("#langBox .lang-chip").forEach((chip) => {
    chip.classList.toggle("active", chip.dataset.lang === S.selectedLanguage);
  });
  applyFormLanguage();
  updateLangHint();
  renderCoverGrid();
  renderRoomVisual();
  g10ApplyRegion();
}

function setPopOpen(button, menu, open) {
  if (!button || !menu) return;
  menu.classList.toggle("hidden", !open);
  button.setAttribute("aria-expanded", open ? "true" : "false");
}

function closeNavPops() {
  setPopOpen($("#regionBtn"), $("#regionMenu"), false);
  setPopOpen($("#navMenuBtn"), $("#navMenu"), false);
}

$("#regionBtn")?.addEventListener("click", (event) => {
  event.stopPropagation();
  const open = $("#regionMenu")?.classList.contains("hidden");
  closeNavPops();
  setPopOpen($("#regionBtn"), $("#regionMenu"), open);
});

$("#navMenuBtn")?.addEventListener("click", (event) => {
  event.stopPropagation();
  const open = $("#navMenu")?.classList.contains("hidden");
  closeNavPops();
  setPopOpen($("#navMenuBtn"), $("#navMenu"), open);
});

$("#regionMenu")?.addEventListener("click", (event) => {
  const item = event.target.closest("[data-region]");
  if (!item) return;
  try {
    localStorage.setItem("pt_region", item.dataset.region);
  } catch {}
  applyRegion(item.dataset.region);
  closeNavPops();
});

$("#navMenu")?.addEventListener("click", (event) => {
  if (event.target.closest("a")) closeNavPops();
});

document.addEventListener("click", (event) => {
  if (!event.target.closest(".nav-pop")) closeNavPops();
});

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") closeNavPops();
});

// 開房表格：揀「台灣」時，有 data-zh 嘅說明文字轉做書面語；揀返「香港」就還原。
// 題庫分類名本身係篩選用嘅 key，唔改；台灣版淨係轉顯示文字。
const CATEGORY_LABEL_ZH = { "網絡梗起源": "網路梗起源" };
function categoryLabel(category) {
  return S.selectedLanguage === "zh" ? (CATEGORY_LABEL_ZH[category] || category) : category;
}

function applyFormLanguage() {
  const zh = S.selectedLanguage === "zh";
  document.querySelectorAll("#catBox .filter-chip").forEach((el) => {
    el.textContent = categoryLabel(el.dataset.category);
  });
  document.querySelectorAll("#createTab [data-zh]").forEach((el) => {
    if (el.dataset.yue === undefined) el.dataset.yue = el.textContent.trim();
    el.textContent = zh ? el.dataset.zh : el.dataset.yue;
  });
  renderG9Preview();
}

// 房間入面嘅說明文字：台灣版房間用書面語。
function lz(yue, zh) {
  return S.room?.language === "zh" ? zh : yue;
}

// 房間入面顯示題庫分類名：跟房間語言（開房表格用 categoryLabel）。
function roomCategoryLabel(category) {
  return S.room?.language === "zh" ? (CATEGORY_LABEL_ZH[category] || category) : category;
}

$("#writeTimeBox")?.addEventListener("click", (event) => {
  const chip = event.target.closest(".write-chip");
  if (!chip) return;

  document
    .querySelectorAll("#writeTimeBox .write-chip")
    .forEach((el) => el.classList.remove("active"));
  chip.classList.add("active");

  S.selectedWriteSeconds = Number(chip.dataset.write) || 60;
});

$("#g4RoundsBox")?.addEventListener("click", (event) => {
  const chip = event.target.closest(".g4-rounds-chip");
  if (!chip) return;

  document
    .querySelectorAll("#g4RoundsBox .g4-rounds-chip")
    .forEach((el) => el.classList.remove("active"));
  chip.classList.add("active");

  S.selectedG4Rounds = Number(chip.dataset.rounds) || 20;
});

$("#g4AnonBox")?.addEventListener("click", (event) => {
  const chip = event.target.closest(".g4-anon-chip");
  if (!chip) return;

  document
    .querySelectorAll("#g4AnonBox .g4-anon-chip")
    .forEach((el) => el.classList.remove("active"));
  chip.classList.add("active");

  S.selectedG4Anonymous = chip.dataset.anon === "1";
});

const G5_SENTENCE_ROUNDS = [10, 15, 25];
const G5_CHAR_ROUNDS = [20, 50, 100];

function renderG5Rounds() {
  const box = $("#g5RoundsBox");
  if (!box) return;

  const mode = S.selectedG5Mode || "sentence";
  const options = mode === "char" ? G5_CHAR_ROUNDS : G5_SENTENCE_ROUNDS;

  box.innerHTML = options
    .map(
      (n, i) => `
        <button
          type="button"
          class="filter-chip g5-rounds-chip ${i === 0 ? "active" : ""}"
          data-rounds="${n}"
        >
          ${n}輪
        </button>
      `
    )
    .join("");

  S.selectedG5Rounds = options[0];
}

$("#g5ModeBox")?.addEventListener("click", (event) => {
  const chip = event.target.closest(".g5-mode-chip");
  if (!chip) return;

  document
    .querySelectorAll("#g5ModeBox .g5-mode-chip")
    .forEach((el) => el.classList.remove("active"));
  chip.classList.add("active");

  S.selectedG5Mode = chip.dataset.mode === "char" ? "char" : "sentence";
  renderG5Rounds();
});

$("#g5RoundsBox")?.addEventListener("click", (event) => {
  const chip = event.target.closest(".g5-rounds-chip");
  if (!chip) return;

  document
    .querySelectorAll("#g5RoundsBox .g5-rounds-chip")
    .forEach((el) => el.classList.remove("active"));
  chip.classList.add("active");

  S.selectedG5Rounds = Number(chip.dataset.rounds) || G5_SENTENCE_ROUNDS[0];
});

/* Game 1 · 心有靈犀 / Game 2 · 9upper 開房設定 */
S.g1VoteSeconds = 10;
S.g1Rounds = 0; // 0 = 無限
S.g2SpeakSeconds = 30;
S.g2Rounds = 5;
S.g2Mode = "online";

function bindChips(boxSel, chipSel, onPick) {
  $(boxSel)?.addEventListener("click", (event) => {
    const chip = event.target.closest(chipSel);
    if (!chip) return;
    document.querySelectorAll(`${boxSel} ${chipSel}`).forEach((el) => el.classList.remove("active"));
    chip.classList.add("active");
    onPick(chip);
  });
}

bindChips("#g1TimeBox", ".g1-time-chip", (chip) => { S.g1VoteSeconds = Number(chip.dataset.sec) || 10; });
bindChips("#g1RoundsBox", ".g1-rounds-chip", (chip) => { S.g1Rounds = Number(chip.dataset.rounds) || 0; });
bindChips("#g2ModeBox", ".g2-mode-chip", (chip) => { S.g2Mode = chip.dataset.mode === "offline" ? "offline" : "online"; });
bindChips("#g2TimeBox", ".g2-time-chip", (chip) => { S.g2SpeakSeconds = Number(chip.dataset.sec) || 30; });
bindChips("#g2RoundsBox", ".g2-rounds-chip", (chip) => {
  const custom = $("#g2RoundsCustom");
  if (chip.dataset.rounds === "custom") {
    custom?.classList.remove("hidden");
    custom?.focus();
    S.g2Rounds = null;
  } else {
    custom?.classList.add("hidden");
    S.g2Rounds = Number(chip.dataset.rounds) || 5;
  }
});
$("#g2RoundsCustom")?.addEventListener("input", () => {
  const box = $("#g2RoundsCustom");
  const n = Number(box.value);
  if (Number.isInteger(n) && n >= 1 && n <= 30) {
    S.g2Rounds = n;
    box.style.borderColor = "";
  } else {
    S.g2Rounds = null;
    box.style.borderColor = box.value ? "var(--yellow-deep)" : "";
  }
});

/* Game 6 · Sync 唔 Sync 開房設定 */
S.g6AnswerSeconds = 20;
S.g6Rounds = 10;
S.g6VoteSeconds = 10;
S.g6Mode = "classic";

$("#g6ModeBox")?.addEventListener("click", (event) => {
  const chip = event.target.closest(".g6-mode-chip");
  if (!chip) return;
  document.querySelectorAll("#g6ModeBox .g6-mode-chip").forEach((el) => el.classList.remove("active"));
  chip.classList.add("active");
  S.g6Mode = chip.dataset.mode === "meet" ? "meet" : "classic";
  $("#g6RoundsWrap")?.classList.toggle("hidden", S.g6Mode === "meet");
  $("#g6ModeNote")?.classList.toggle("hidden", S.g6Mode !== "meet");
});

$("#g6TimeBox")?.addEventListener("click", (event) => {
  const chip = event.target.closest(".g6-time-chip");
  if (!chip) return;
  document.querySelectorAll("#g6TimeBox .g6-time-chip").forEach((el) => el.classList.remove("active"));
  chip.classList.add("active");
  S.g6AnswerSeconds = Number(chip.dataset.sec) || 20;
});

$("#g6RoundsBox")?.addEventListener("click", (event) => {
  const chip = event.target.closest(".g6-rounds-chip");
  if (!chip) return;
  document.querySelectorAll("#g6RoundsBox .g6-rounds-chip").forEach((el) => el.classList.remove("active"));
  chip.classList.add("active");
  const custom = $("#g6RoundsCustom");
  if (chip.dataset.rounds === "custom") {
    custom?.classList.remove("hidden");
    custom?.focus();
    S.g6Rounds = null;
  } else {
    custom?.classList.add("hidden");
    S.g6Rounds = Number(chip.dataset.rounds) || 10;
  }
});

$("#g6RoundsCustom")?.addEventListener("input", () => {
  const box = $("#g6RoundsCustom");
  const n = Number(box.value);
  if (Number.isInteger(n) && n >= 3 && n <= 30) {
    S.g6Rounds = n;
    box.style.borderColor = "";
  } else {
    S.g6Rounds = null;
    box.style.borderColor = box.value ? "var(--yellow-deep)" : "";
  }
});

document.querySelectorAll(".g6-step-btn").forEach((button) => {
  button.addEventListener("click", () => {
    const next = S.g6VoteSeconds + Number(button.dataset.step || 0);
    S.g6VoteSeconds = Math.min(30, Math.max(5, next));
    const label = $("#g6VoteLabel");
    if (label) label.textContent = `${S.g6VoteSeconds} 秒`;
  });
});

/* Game 7 · 數字炸彈 開房設定 */
S.g7Rounds = 5;
S.g7TurnSeconds = 10;

bindChips("#g7TimeBox", ".g7-time-chip", (chip) => { S.g7TurnSeconds = Number(chip.dataset.sec) || 10; });
bindChips("#g7RoundsBox", ".g7-rounds-chip", (chip) => {
  const custom = $("#g7RoundsCustom");
  if (chip.dataset.rounds === "custom") {
    custom?.classList.remove("hidden");
    custom?.focus();
    S.g7Rounds = null;
  } else {
    custom?.classList.add("hidden");
    S.g7Rounds = Number(chip.dataset.rounds) || 5;
  }
});
$("#g7RoundsCustom")?.addEventListener("input", () => {
  const box = $("#g7RoundsCustom");
  const n = Number(box.value);
  if (Number.isInteger(n) && n >= 1 && n <= 20) {
    S.g7Rounds = n;
    box.style.borderColor = "";
  } else {
    S.g7Rounds = null;
    box.style.borderColor = box.value ? "var(--yellow-deep)" : "";
  }
});

/* Game 8 · Battleship 開房設定 */
S.g8Rounds = 3;
S.g8TurnSeconds = 20;
bindChips("#g8RoundsBox", ".g8-rounds-chip", (chip) => { S.g8Rounds = Number(chip.dataset.rounds) || 3; });
bindChips("#g8TimeBox", ".g8-time-chip", (chip) => { S.g8TurnSeconds = Number(chip.dataset.sec) || 20; });

/* Game 9 · 心中有數 開房設定 */
S.g9Rounds = 2;
S.g9GuessSeconds = 30;
bindChips("#g9RoundsBox", ".g9-rounds-chip", (chip) => { S.g9Rounds = Number(chip.dataset.rounds) || 2; renderG9Preview(); });
bindChips("#g9TimeBox", ".g9-time-chip", (chip) => { S.g9GuessSeconds = Number(chip.dataset.sec) || 30; });

/* Game 10 · Royal Letter 宮廷密函 開房設定 */
S.g11TurnSeconds = 15;
S.g11Assist = false;

/* =========================
   房間
========================= */

// 宮廷密函：先打開自己嘅開房設定（rl-ui.js），喺嗰度撳「開房」先真正建立房間
$("#createBtn")?.addEventListener("click", () => {
  if (S.selectedGame === "game11" && typeof g11OpenSettings === "function") return g11OpenSettings();
  createRoom();
});
$("#joinBtn")?.addEventListener("click", joinRoom);
$("#closeGame")?.addEventListener("click", leaveRoom);

// 音效開關（預設開；記住上次揀咩）
function renderSfxToggle() {
  const btn = $("#sfxToggle");
  if (!btn || !window.SFX) return;
  const on = !SFX.isMuted();
  btn.textContent = on ? "🔊" : "🔇";
  btn.setAttribute("aria-pressed", on ? "true" : "false");
  btn.setAttribute("aria-label", on ? lz("音效：開", "音效：開") : lz("音效：熄", "音效：關"));
  btn.classList.toggle("off", !on);
}
$("#sfxToggle")?.addEventListener("click", () => {
  if (!window.SFX) return;
  SFX.setMuted(!SFX.isMuted());
  renderSfxToggle();
  if (!SFX.isMuted()) SFX.play("submit");
});
renderSfxToggle();

// 背景音樂：首頁同等候室播 Pixel Lounge；開咗局就停（各遊戲 BGM 之後再加）
function updateBgm() {
  if (!window.BGM) return;
  const g = S.room?.gameState;
  const inLobby = !S.room || !g || g.phase === "waiting";
  if (inLobby) BGM.play("pixel");
  else BGM.stop();
}

function renderBgmToggles() {
  if (!window.BGM) return;
  const on = !BGM.isMuted();
  document.querySelectorAll(".bgm-toggle").forEach((btn) => {
    btn.classList.toggle("off", !on);
    btn.setAttribute("aria-pressed", on ? "true" : "false");
    btn.setAttribute("aria-label", on ? "背景音樂：開" : "背景音樂：關");
  });
}
document.querySelectorAll(".bgm-toggle").forEach((btn) =>
  btn.addEventListener("click", () => {
    if (!window.BGM) return;
    BGM.setMuted(!BGM.isMuted());
    renderBgmToggles();
    updateBgm();
  })
);
renderBgmToggles();
updateBgm();
$("#joinCode")?.addEventListener("input", () => {
  const input = $("#joinCode");
  const button = $("#joinBtn");

  if (!input || !button) return;

  const code = input.value.trim().toUpperCase();
  input.value = code;

  const valid = /^[A-Z0-9]{6}$/.test(code);

  button.classList.toggle(
    "btn-yellow",
    valid
  );

  button.classList.toggle(
    "btn-blue",
    !valid
  );
});
async function createRoom() {
  try {
    if (!HTTP_BASE) {
      throw new Error("Worker 網址未設定，請檢查 config.js。");
    }

    S.nickname = $("#createName")?.value.trim() || "玩家";

    if (S.selectedGame === "game2" && !S.g2Rounds) {
      throw new Error("自定義回合數要喺 1 至 30 之間。");
    }

    if (S.selectedGame === "game6" && S.g6Mode !== "meet" && !S.g6Rounds) {
      throw new Error(S.selectedLanguage === "zh" ? "自訂回合數須介於 3 至 30 之間。" : "自定義回合數要喺 3 至 30 之間。");
    }

    if (S.selectedGame === "game7" && !S.g7Rounds) {
      throw new Error(S.selectedLanguage === "zh" ? "自訂回合數須介於 1 至 20 之間。" : "自定義回合數要喺 1 至 20 之間。");
    }

    const res = await fetch(`${HTTP_BASE}/api/rooms`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        game: S.selectedGame,
        filters: { categories: S.selectedGame === "game12" ? G12UI.categories() : S.filters },
        g12Rounds: S.selectedGame === "game12" ? G12UI.rounds() : null,
        rounds: S.selectedGame === "game3" ? (S.selectedRounds || null) : null,
        writeSeconds: S.selectedGame === "game3" ? (S.selectedWriteSeconds || 60) : null,
        language: S.selectedGame === "game11" ? "yue" : (S.selectedGame === "game1" || S.selectedGame === "game2" || S.selectedGame === "game3" || S.selectedGame === "game4" || S.selectedGame === "game5" || S.selectedGame === "game6" || S.selectedGame === "game7" || S.selectedGame === "game8" || S.selectedGame === "game9" || S.selectedGame === "game12") ? (S.selectedLanguage || "yue") : S.selectedGame === "game10" ? "yue" : null,
        g11TurnSeconds: S.selectedGame === "game11" ? S.g11TurnSeconds : null,
        g11Assist: S.selectedGame === "game11" ? !!S.g11Assist : null,
        g1VoteSeconds: S.selectedGame === "game1" ? S.g1VoteSeconds : null,
        g1Rounds: S.selectedGame === "game1" ? S.g1Rounds : null,
        g2SpeakSeconds: S.selectedGame === "game2" ? S.g2SpeakSeconds : null,
        g2Rounds: S.selectedGame === "game2" ? S.g2Rounds : null,
        g2Mode: S.selectedGame === "game2" ? (S.g2Mode || "online") : null,
        g6AnswerSeconds: S.selectedGame === "game6" ? S.g6AnswerSeconds : null,
        g6Rounds: S.selectedGame === "game6" ? S.g6Rounds : null,
        g6VoteSeconds: S.selectedGame === "game6" ? S.g6VoteSeconds : null,
        g6Mode: S.selectedGame === "game6" ? S.g6Mode : null,
        g7TurnSeconds: S.selectedGame === "game7" ? S.g7TurnSeconds : null,
        g7Rounds: S.selectedGame === "game7" ? S.g7Rounds : null,
        g8TurnSeconds: S.selectedGame === "game8" ? S.g8TurnSeconds : null,
        g8Rounds: S.selectedGame === "game8" ? S.g8Rounds : null,
        g9GuessSeconds: S.selectedGame === "game9" ? S.g9GuessSeconds : null,
        g9Rounds: S.selectedGame === "game9" ? S.g9Rounds : null,
        g10Count: S.selectedGame === "game10" ? S.g10Count : null,
        g10Types: S.selectedGame === "game10" ? S.g10Types : null,
        g10Pace: S.selectedGame === "game10" ? S.g10Pace : null,
        g4Rounds: S.selectedGame === "game4" ? (S.selectedG4Rounds || 20) : null,
        g4Anonymous: S.selectedGame === "game4" ? (S.selectedG4Anonymous !== false) : null,
        g5Mode: S.selectedGame === "game5" ? (S.selectedG5Mode || "sentence") : null,
        g5Rounds: S.selectedGame === "game5" ? (S.selectedG5Rounds || null) : null
      })
    }).then((r) => r.json());

    if (!res.ok) throw new Error(res.error || "建立房間失敗。");

    await connectRoom(res.roomCode, "create");

  } catch (error) {
    showError(error.message);
  }
}

async function joinRoom() {
  try {
    if (!HTTP_BASE) {
      throw new Error("Worker 網址未設定，請檢查 config.js。");
    }

    const code = $("#joinCode")?.value.trim().toUpperCase();

    if (!/^[A-Z0-9]{6}$/.test(code)) {
      throw new Error("房間號要 6 位英數字。");
    }

    S.nickname = $("#joinName")?.value.trim() || "玩家";

    const saved = loadSession(code);

    if (saved?.token) {
      try {
        await connectRoom(code, "reconnect", saved);
        return;
      } catch {
        // 儲存住嘅身份已經失效（例如個房重開過），清走佢再當新玩家加入。
        clearSession(code);
      }
    }

    await connectRoom(code, "join");

  } catch (error) {
    showError(error.message);
  }
}

function teardown() {
  clearInterval(S.timer);
  S.timer = null;

  clearTimeout(S.reconnectTimer);
  S.reconnectTimer = null;

  S.intentionalClose = true;

  if (S.socket) {
    try { S.socket.close(); } catch {}
  }

  S.socket = null;
}

function openSocket(code, mode, saved) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(`${WS_BASE}/websocket?room=${code}`);
    let settled = false;

    socket.addEventListener("open", () => {
      socket.send(JSON.stringify(
        mode === "reconnect"
          ? { type: "hello", mode: "reconnect", playerId: saved.playerId, token: saved.token, nickname: S.nickname }
          : { type: "hello", mode, nickname: S.nickname, clientId: getClientId() }
      ));
    });

    socket.addEventListener("message", (event) => {
      let message;

      try {
        message = JSON.parse(event.data);
      } catch {
        return;
      }

      if (!settled) {
        if (message.type === "welcome") {
          settled = true;
          S.reconnectAttempts = 0;
          resolve(socket);
        } else if (message.type === "error") {
          settled = true;
          reject(new Error(message.message || "連線失敗。"));
          try { socket.close(); } catch {}
          return;
        }
      }

      handleServerMessage(message);
    });

    socket.addEventListener("close", () => {
      if (!settled) {
        settled = true;
        reject(new Error("連線失敗，請再試一次。"));
        return;
      }

      // 呢個已經係舊 socket（已經被新連線取代咗），唔使再處理。
      if (S.socket !== socket) return;

      setConnectionStatus("CONNECTING", false);

      if (S.intentionalClose || !S.room) return;

      // 意外斷線就自動嘗試重連，逐次加長等待時間。
      S.reconnectAttempts = (S.reconnectAttempts || 0) + 1;
      const delay = Math.min(1000 * S.reconnectAttempts, 8000);
      const code2 = S.room.code;
      const savedSession = loadSession(code2);

      clearTimeout(S.reconnectTimer);
      S.reconnectTimer = setTimeout(() => {
        if (!S.room || S.room.code !== code2) return;
        connectRoom(code2, "reconnect", savedSession).catch((error) => {
          flash("重連失敗：" + error.message);
        });
      }, delay);
    });

    socket.addEventListener("error", () => {});
  });
}

async function connectRoom(code, mode, saved = null) {
  if (!HTTP_BASE) {
    throw new Error("Worker 網址未設定，請檢查 config.js。");
  }

  // teardown() 會標記 intentionalClose=true 同埋斷開舊嘅連線；
  // 呢個 flag 要留到新連線真正接手先解除，
  // 否則舊 socket 嘅 close 事件可能會同新連線嘅重連邏輯撞埋一齊。
  teardown();

  G12UI.reset();
  S.room = { code };
  S.chat = [];
  S.role = null;
  S.explanation = null;
  S.myVote = undefined;
  S.g1SelectedPair = undefined;
  S.g3RenderKey = null;
  S.g4RenderKey = null;
  S.g5RenderKey = null;

  document.documentElement.style.setProperty(
    "--game-accent",
    GAME_ACCENTS[S.selectedGame] || GAME_ACCENTS.game1
  );

  $("#roomPanel").innerHTML = "";
  $("#gamePanel").innerHTML = `
    <div class="eyebrow">
      CONNECTING
    </div>

    <p class="notice">
      連緊線……
    </p>
  `;

  setConnectionStatus("CONNECTING", false);
  showGame();

  const socket = await openSocket(code, mode, saved);
  S.socket = socket;
  S.intentionalClose = false;

  return null;
}

/* =========================
   Server messages
========================= */

function handleServerMessage(message) {

  if (message.type === "kicked") {
    const zhRoom = S.room?.language === "zh";
    const code = S.room?.code || "";
    leaveRoom();
    showKickedNotice(zhRoom, code);
    return;
  }

  if (message.type === "error") {
    flash(message.message);
    window.SFX?.play("error");
    return;
  }

  if (message.type === "welcome") {
    S.playerId = message.playerId;
    S.token = message.token;
    S.room = message.room;
    S.chat = message.room?.chat || [];

    saveSession();
    window.RoomChat?.onWelcome(message.room, message.chatHistory, message.playerId);

    document.documentElement.style.setProperty(
      "--game-accent",
      GAME_ACCENTS[message.room?.game] || GAME_ACCENTS.game1
    );
    applyGameTheme(message.room?.game);
    S.g6Key = null;
    S.g7Key = null;
    S.g11Seen = null;
    S.g11Sel = null;

    setConnectionStatus(
      "CONNECTED",
      true
    );

    renderRoom();
    renderGame();

    return;
  }

  if (message.type === "state") {
  const wasFinal = S.room?.gameState?.phase === "final";
  const isFinal = message.room.gameState?.phase === "final";

  if (isFinal && !wasFinal) {
    S.g1SelectedPair = undefined;
  }

  const prevRoom = S.room;
  S.room = message.room;
  window.SFX?.onState(prevRoom, message.room, S.playerId);
  window.Transition?.onState(prevRoom, message.room, S.playerId);
  window.RoomChat?.onState(message.room);
  (message.room.roomChatDead || []).forEach((m) => window.RoomChat?.onMessage(m));

  // 房間狀態入面嘅 chat 先係準嘅（例如新一題開始時伺服器會清空），
  // 每次 state 都由呢度重新同步，唔靠逐條 chat 訊息儲埋落嚟。
  if (message.room.chat) {
    S.chat = message.room.chat;
  }

  if (message.room.gameState?.phase === "vote") {
    if (
      message.room.gameState.myVote !== null &&
      message.room.gameState.myVote !== undefined
    ) {
      S.myVote = Number(
        message.room.gameState.myVote
      );
    }
  } else {
    S.myVote = undefined;
  }
    if (message.room.viewerRole) {
      S.role = message.room.viewerRole;
    }

    if (message.room.viewerExplanation) {
      S.explanation =
        message.room.viewerExplanation;
    }

    renderRoom();
    renderGame();

    return;
  }

  // 宮廷密函：被提醒準備
  if (message.type === "g11:nudged") {
    g11ShowNudge(message);
    return;
  }
  if (message.type === "g11:nudge-sent") {
    g11Toast(`已經提醒咗 ${message.to}`);
    return;
  }
  if (message.type === "g11:nudge-wait") {
    g11Toast("啱啱先提醒過，等陣再試");
    return;
  }

  // 全房聊天室（chat.js）
  if (message.type === "chat:msg") {
    window.RoomChat?.onMessage(message.msg);
    return;
  }

  if (message.type === "chat:denied") {
    window.RoomChat?.onDenied(message.reason);
    return;
  }

  if (message.type === "private-role") {
    S.role = message.role;
    S.explanation =
      message.explanation || null;

    renderGame();

    return;
  }

  if (message.type === "chat") {
    S.chat.push(message.chat);

    S.chat = S.chat.slice(-100);

    // 唔用 renderGame() 成個畫面重畫，唔係就算得返你自己輸入緊嘅字都會被清空。
    // 淨係加返新一句落個聊天框，其他嘢（包括輸入框入面未send嘅字）唔郁。
    const chatBox = $("#chatBox");

    if (chatBox) {
      chatBox.insertAdjacentHTML(
        "beforeend",
        chatMsgHtml(message.chat)
      );

      scrollChat();
    }
  }
}

/* =========================
   UI
========================= */

function showGame() {
  $("#landing")?.classList.add("hidden");
  $("#gameShell")?.classList.remove("hidden");

  if (S.room?.code) {
    $("#roomLabel").textContent =
      S.room.code;
  }

  applyGameTheme(S.room?.game);
}

// 每隻 game 嘅主題色由 #gameShell 嘅 data-game 決定（見 style.css「新版遊戲畫面」）。
function applyGameTheme(game) {
  const shell = $("#gameShell");
  if (shell && game) shell.dataset.game = game;

  const label = $("#gameLabel");
  if (label) {
    label.textContent = GAME_NAMES[game] || "";
    label.classList.toggle("hidden", !GAME_NAMES[game]);
  }
}

function leaveRoom() {
  clearInterval(S.timer);

  if (S.socket && S.socket.readyState === WebSocket.OPEN) {
    try {
      S.socket.send(JSON.stringify({ type: "leave" }));
    } catch {}
  }

  teardown();

  clearSession();

  S.room = null;
  S.playerId = null;
  S.token = null;
  S.role = null;
  S.explanation = null;
  S.chat = [];
  window.RoomChat?.reset();

  showError("");

  $("#gameShell")?.classList.add("hidden");
  $("#landing")?.classList.remove("hidden");
  updateBgm();

  window.scrollTo(0, 0);
}

function setConnectionStatus(text, online) {
  const badge = $("#connBadge");

  if (!badge) return;

  badge.textContent = text;
  badge.classList.toggle("online", online);
}

function flash(text) {
  const panel = $("#gamePanel");

  if (!panel) return;

  panel.insertAdjacentHTML(
    "afterbegin",
    `<div class="status error g4-flash">${esc(text)}</div>`
  );

  const el = panel.querySelector(".g4-flash");
  if (el) {
    setTimeout(() => el.remove(), 2000);
  }
}

window.RoomChat?.init((message) => send(message));

function send(message) {
  if (!S.socket || S.socket.readyState !== WebSocket.OPEN || !S.token) {
    flash("未連線，請等重連後再試。");
    return;
  }

  try {
    S.socket.send(JSON.stringify(message));
    window.SFX?.onSend(message);
  } catch (error) {
    flash(error.message || "操作失敗。");
  }
}

/* =========================
   Room UI
========================= */

function renderRoom() {
  const room = S.room;

  if (!room?.players) return;

  const roomPanel = $("#roomPanel");

  const isPlaying =
    room.gameState &&
    room.gameState.phase &&
    room.gameState.phase !== "waiting";

  $("#gameShell")?.classList.toggle("is-playing", !!isPlaying);

  if (isPlaying) {
    roomPanel.classList.remove("hidden");
    renderScoreboard(room);
    return;
  }

  roomPanel.classList.remove("hidden");

  roomPanel.innerHTML = `
    <div
      class="row"
      style="justify-content:space-between;align-items:end"
    >
      <div>
        <div class="eyebrow">
          ROOM CODE
        </div>

        <div class="lobby-code">
          <strong>${esc(room.code)}</strong>
        </div>
      </div>

      <div>
        <div class="eyebrow">
          GAME
        </div>

        <b>
          ${GAME_NAMES[room.game] || "未知遊戲"}
        </b>
      </div>
    </div>

    ${
      room.game === "game1" && room.g1Settings
        ? `<p class="notice" style="margin:10px 0 0">
            投票 ${Math.round(room.g1Settings.voteMs / 1000)} 秒 ·
            ${room.g1Settings.rounds ? `${room.g1Settings.rounds} 輪` : "無限輪數（房主結算）"}
          </p>`
        : room.game === "game2" && room.g2Settings
        ? `<p class="notice" style="margin:10px 0 0">
            每人發言 ${Math.round(room.g2Settings.speakMs / 1000)} 秒 · ${room.g2Settings.rounds} 輪 · ${room.g2Settings.mode === "offline" ? "線下版" : "線上版"}
          </p>`
        : ""
    }

    ${
      room.game === "game6" && room.g6Settings
        ? `<p class="notice" style="margin:10px 0 0">
            ${
              room.g6Settings.mode === "meet"
                ? `${lz("相遇模式（2–4 人，最多估 300 次）", "相遇模式（2–4 人，最多猜 300 次）")} · ${lz("每次", "每次")} ${Math.round(room.g6Settings.answerMs / 1000)} 秒 ·`
                : `${lz("每 round", "每回合")} ${Math.round(room.g6Settings.answerMs / 1000)} 秒 · ${room.g6Settings.rounds} ${lz("round", "回合")} ·`
            }
            投票合併 ${Math.round(room.g6Settings.voteMs / 1000)} 秒 ·
            ${room.language === "zh" ? "台灣版" : "香港版"}
          </p>`
        : room.game === "game7" && room.g7Settings
        ? `<p class="notice" style="margin:10px 0 0">
            ${room.g7Settings.rounds} 個回合 ·
            ${lz("每次估數", "每次猜數")} ${Math.round(room.g7Settings.turnMs / 1000)} 秒 ·
            炸彈範圍 1–100 ·
            ${room.language === "zh" ? "台灣版" : "香港版"}
          </p>`
        : room.game === "game8" && room.g8Settings
        ? `<p class="notice" style="margin:10px 0 0">
            ${room.g8Settings.rounds} 局 ·
            ${lz("每炮", "每砲")} ${Math.round(room.g8Settings.turnMs / 1000)} 秒 ·
            ${room.language === "zh" ? "台灣版" : "香港版"}
          </p>${g8LobbyHtml(room)}`
        : room.game === "game9" && room.g9Settings
        ? g9LobbyHtml(room)
        : room.game === "game10" && room.g10Settings
        ? g10LobbyHtml(room)
        : room.game === "game12" && room.g12Settings
        ? `<p class="notice" style="margin:10px 0 0">
            ${room.g12Settings.rounds ? room.g12Settings.rounds + " 題" : "無限回合"} · 不限時 · ${room.language === "zh" ? "繁體中文" : "廣東話"}
          </p>`
        : room.game === "game11" && room.g11Settings
        ? `<p class="notice" style="margin:10px 0 0">
            每次出牌 ${Math.round(room.g11Settings.turnMs / 1000)} 秒 ·
            記牌輔助${room.g11Settings.assist ? "開" : "關"} ·
            3 人局 5 枚好感、4 人局 4 枚 ·
            香港版
          </p>`
        : ""
    }

    <div style="height:14px"></div>

   <div class="players">
  ${
    room.players.map(
      (player) => `
        <div
          class="player ${
            player.host
              ? "host"
              : ""
          }"
          style="
            display:flex;
            justify-content:space-between;
            align-items:center;
            gap:10px;
          "
        >
          <div>
            ${
              player.host
                ? `<span class="host-crown"><svg viewBox="0 0 24 24"><path d="M3 9 L7 12 L12 6 L17 12 L21 9 L19 16 L5 16 Z" fill="#F2D965"/><circle cx="3" cy="9" r="1.4" fill="#1f2740"/><circle cx="12" cy="6" r="1.4" fill="#1f2740"/><circle cx="21" cy="9" r="1.4" fill="#1f2740"/></svg></span>`
                : ""
            }

            <strong class="player-name">   ${esc(player.nickname)} </strong>

            ${
              player.id === S.playerId
                ? `<span class="you-tag">你</span>`
                : ""
            }

            <span style="opacity:.65">
              ${
                player.connected
                  ? "●"
                  : "○"
              }
            </span>

            ${
              player.score
                ? ` · ${player.score} 分`
                : ""
            }
          </div>
${
  room.hostId === S.playerId &&
  player.id !== S.playerId &&
  (!room.gameState || room.gameState.phase === "waiting")
    ? `<button type="button" class="player-more" data-pid="${esc(player.id)}" aria-label="${esc(player.nickname)} ${lz("選項", "選項")}">
        <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg>
      </button>`
    : ""
}
${
  player.host
    ? ""
    : `
      <span
        class="${
          player.ready
            ? "ready-label"
            : "not-ready-label"
        }"
      >
        ${
          player.ready
            ? "✓ Ready"
            : "未準備"
        }
      </span>
    `
}
        </div>
      `
    ).join("")
  }
</div>

 ${ 
  room.hostId === S.playerId &&
  (
    !room.gameState ||
    room.gameState.phase === "waiting"
  )
  ? (() => {
      const connectedPlayers =
  room.players.filter(
    (p) => p.connected
  );

const connectedCount =
  connectedPlayers.length;

const allReady =
  connectedCount >= (room.g11Settings ? room.g11Settings.minPlayers : 2) &&
  connectedPlayers
    .filter(
      (p) => !p.host
    )
    .every(
      (p) => p.ready
    );

const canStart =
  room.hostId === S.playerId &&
  allReady;

      return `
        <div style="margin-top:15px;display:flex;gap:10px;flex-wrap:wrap">
          <button
            id="startBtn"
            class="btn ${canStart ? "btn-green" : "btn-disabled"}"
            ${canStart ? "" : "disabled"}
          >
            START GAME
          </button>

          <button
            id="leaveBtn"
            class="btn btn-outline"
          >
            LEAVE ROOM
          </button>
        </div>
      `;
    })()
  : `
      <div style="margin-top:15px;display:flex;gap:10px;flex-wrap:wrap">
        <button
          id="readyBtn"
          class="btn ${
            room.players.find(p => p.id === S.playerId)?.ready
              ? "btn-green"
              : "btn-ready"
          }"
        >
          ${
            room.players.find(p => p.id === S.playerId)?.ready
              ? "✓ Ready"
              : "Ready？"
          }
        </button>

        <button
          id="leaveBtn"
          class="btn btn-outline"
        >
          LEAVE ROOM
        </button>
      </div>
    `
}

    <p class="notice">
      ${
        room.players
          .filter((p) => p.connected)
          .length
      }/${room.g11Settings ? room.g11Settings.maxPlayers : 6} 人在線。
      ${lz("夠人就可以開始。", "人數足夠就可以開始。")}
    </p>
  `;

const currentPlayer =
  room.players.find(
    p => p.id === S.playerId
  );

document.querySelectorAll(".player-more").forEach((btn) => {
  btn.addEventListener("click", () => openHostSheet(btn.dataset.pid));
});

$("#readyBtn")?.addEventListener(
  "click",
  () => {
    send({
      type: "ready",
      ready: !currentPlayer?.ready
    });
  }
);
  
const startBtn = $("#startBtn");

startBtn?.addEventListener("click", async () => {
  if (startBtn.disabled) return;

  const ok = await askConfirm(
    lz("肯定開始遊戲？", "確定開始遊戲？")
  );

  if (ok) {
    send({ type: "start" });
  }
});

$("#leaveBtn")?.addEventListener(
  "click",
  leaveRoom
);
}

function renderScoreboard(room) {
  if (room.game === "game12") { G12UI.players(room); return; }
  const roomPanel = $("#roomPanel");
  if (!roomPanel) return;

  const raterId = room.gameState?.raterId || null;
  const nextRaterId = room.gameState?.nextRaterId || null;

  const sorted = [...room.players].sort(
    (a, b) => (b.score || 0) - (a.score || 0)
  );

  roomPanel.innerHTML = `
    <div class="sb-head">
      <div class="eyebrow">SCOREBOARD</div>
      <div class="eyebrow">${esc(room.code)}</div>
    </div>

    <div class="sb-list">
      ${sorted
        .map((p, index) => {
          const isHost = p.id === room.hostId;
          const isRater = raterId && p.id === raterId;
          const isNextRater = nextRaterId && p.id === nextRaterId;
          const isMe = p.id === S.playerId;
          const g7 = room.game === "game7" && room.gameState && room.gameState.phase !== "gameover" ? room.gameState : null;
          const g7Out = !!(g7 && Array.isArray(g7.alive) && !g7.alive.includes(p.id));
          const g7Turn = !!(g7 && g7.phase === "turn" && g7.currentId === p.id);
          const g8 = room.game === "game8" && room.gameState && room.gameState.phase !== "gameover" ? room.gameState : null;
          const g8Team = g8 && g8.mode === "team" ? (g8.teams?.navy || []).includes(p.id) ? "navy" : (g8.teams?.pirate || []).includes(p.id) ? "pirate" : "" : "";
          const g8Out = !!(g8 && g8.mode === "brawl" && g8.boards?.find((b) => b.id === p.id)?.dead);
          const g8Turn = !!(g8 && g8.phase === "turn" && g8.shooter === p.id);
          const g9 = room.game === "game9" && room.gameState && room.gameState.phase !== "gameover" ? room.gameState : null;
          const g9Psy = !!(g9 && g9.psychicId === p.id);
          const g9Locked = !!(g9 && g9.phase === "guess" && (g9.lockedIds || []).includes(p.id));
          const g10 = room.game === "game10" && room.gameState && room.gameState.phase === "answer" ? room.gameState : null;
          const g10Locked = !!(g10 && (g10.lockedIds || []).includes(p.id));
          const g11 = room.game === "game11" && room.gameState && room.gameState.phase === "turn" ? room.gameState : null;
          const g11Out = !!(g11 && (g11.players || []).includes(p.id) && !(g11.alive || []).includes(p.id));
          const g11Turn = !!(g11 && g11.currentId === p.id);
          const g11Prot = !!(g11 && (g11.protected || []).includes(p.id));

          return `
            <div class="sb-row ${isMe ? "me" : ""} ${g7Out || g8Out || g11Out ? "g7-out" : ""} ${g7Turn || g8Turn || g9Psy || g11Turn ? "g7-turn" : ""}" style="opacity:${p.connected ? (g7Out || g8Out || g11Out ? ".55" : "1") : ".5"}">
              <span class="sb-rank">${index + 1}</span>
              <span class="sb-name">
                ${
                  isHost
                    ? `<span class="host-crown"><svg viewBox="0 0 24 24"><path d="M3 9 L7 12 L12 6 L17 12 L21 9 L19 16 L5 16 Z" fill="#F2D965"/><circle cx="3" cy="9" r="1.4" fill="#1f2740"/><circle cx="12" cy="6" r="1.4" fill="#1f2740"/><circle cx="21" cy="9" r="1.4" fill="#1f2740"/></svg></span>`
                    : ""
                }${esc(p.nickname)}${isMe ? "（你）" : ""}
                ${isRater ? '<span class="sb-tag">莊家</span>' : ""}
                ${isNextRater ? '<span class="sb-tag">下一位莊家</span>' : ""}
                ${g7Out ? `<span class="sb-tag">${esc(g7T().outTag)}</span>` : ""}
                ${g7Turn ? `<span class="sb-tag">${esc(g7T().turnTag)}</span>` : ""}
                ${g8Team ? `<span class="sb-tag g8-sb-${g8Team}">${esc(g8T().teams[g8Team])}</span>` : ""}
                ${g8Out ? `<span class="sb-tag">${esc(g8T().out)}</span>` : ""}
                ${g8Turn ? `<span class="sb-tag">${esc(g8T().shooterTag)}</span>` : ""}
                ${g9Psy ? `<span class="sb-tag">${esc(g9T().tagPsy)}</span>` : ""}
                ${g9Locked ? `<span class="sb-tag">${esc(g9T().tagLocked)}</span>` : ""}
                ${g10Locked ? `<span class="sb-tag">${esc(G10_TYPE_META[g10.type]?.verb || "已作答")}</span>` : ""}
                ${g11Out ? '<span class="sb-tag">出局</span>' : ""}
                ${g11Turn ? '<span class="sb-tag">出牌中</span>' : ""}
                ${g11Prot ? '<span class="sb-tag">受保護</span>' : ""}
              </span>
              <b class="sb-score">${p.score || 0}</b>
            </div>
          `;
        })
        .join("")}
    </div>

    ${
      S.room?.game === "game6" &&
      room.hostId === S.playerId &&
      room.gameState?.phase !== "gameover"
        ? `<button
            class="btn btn-outline"
            style="margin-top:8px;font-size:13px;padding:10px"
            onclick="g6EndEarly()"
          >
            提前結算
          </button>`
        : ""
    }

    ${
      S.room?.game === "game8" &&
      room.hostId === S.playerId &&
      room.gameState?.phase !== "gameover"
        ? `<button
            class="btn btn-outline"
            style="margin-top:8px;font-size:13px;padding:10px"
            onclick="g8EndEarly()"
          >
            提前結算
          </button>`
        : ""
    }

    ${
      S.room?.game === "game10" &&
      room.hostId === S.playerId &&
      room.gameState?.phase !== "gameover"
        ? `<button
            class="btn btn-outline"
            style="margin-top:8px;font-size:13px;padding:10px"
            onclick="g10EndEarly()"
          >
            提前結算
          </button>`
        : ""
    }

    ${
      S.room?.game === "game9" &&
      room.hostId === S.playerId &&
      room.gameState?.phase !== "gameover"
        ? `<button
            class="btn btn-outline"
            style="margin-top:8px;font-size:13px;padding:10px"
            onclick="g9EndEarly()"
          >
            ${esc(g9T().endEarly)}
          </button>`
        : ""
    }

    ${
      S.room?.game === "game11" &&
      room.hostId === S.playerId &&
      room.gameState?.phase !== "gameover"
        ? `<button
            class="btn btn-outline"
            style="margin-top:8px;font-size:13px;padding:10px"
            onclick="g11EndEarly()"
          >
            提前結算
          </button>`
        : ""
    }

    ${
      S.room?.game === "game7" &&
      room.hostId === S.playerId &&
      room.gameState?.phase !== "gameover"
        ? `<button
            class="btn btn-outline"
            style="margin-top:8px;font-size:13px;padding:10px"
            onclick="g7EndEarly()"
          >
            提前結算
          </button>`
        : ""
    }

    ${
      S.room?.game === "game3" &&
      room.hostId === S.playerId &&
      room.gameState?.phase !== "gameover"
        ? `<button
            class="btn btn-outline"
            style="margin-top:8px;font-size:13px;padding:10px"
            onclick="g3EndEarly()"
          >
            提前結算
          </button>`
        : ""
    }

    ${
      S.room?.game === "game4" &&
      room.hostId === S.playerId &&
      room.gameState?.phase !== "gameover"
        ? `<button
            class="btn btn-outline"
            style="margin-top:8px;font-size:13px;padding:10px"
            onclick="g4EndEarly()"
          >
            提前結算
          </button>`
        : ""
    }

    <button
      class="btn btn-outline"
      style="margin-top:8px;font-size:13px;padding:10px"
      onclick="leaveRoom()"
    >
      LEAVE ROOM
    </button>
  `;
}

window.g3EndEarly = async () => {
  const ok = await askConfirm("肯定提前結算？之後就唔可以再繼續呢局。");
  if (!ok) return;
  send({ type: "g3:end" });
};

window.g4EndEarly = async () => {
  const ok = await askConfirm("肯定提前結算？之後就唔可以再繼續呢局。");
  if (!ok) return;
  send({ type: "g4:end" });
};

/* =========================
   Game state
========================= */

function renderGame() {
  const game =
    S.room?.gameState;

  updateBgm();

  if (S.room?.game !== "game8" || !game || game.phase === "waiting") {
    $("#gamePanel")?.classList.remove("g8-hot");
    const shell = $("#gameShell");
    if (shell) shell.dataset.g8team = "";
  }

  if (!game || game.phase === "waiting") {
    $("#gamePanel").innerHTML = `
      <div class="eyebrow">
        READY
      </div>

      <h2 class="title">
        WAIT FOR<br>
        <span>YOUR FRIENDS.</span>
      </h2>

      <p class="notice">
        ${lz("夠人數之後，房主就可以開始。", "人數足夠後，房主就可以開始。")}
      </p>
    `;

    return;
  }

  if (S.room.game === "game1") {
    renderGame1(game);
  } else if (S.room.game === "game3") {
    renderGame3(game);
  } else if (S.room.game === "game4") {
    renderGame4(game);
  } else if (S.room.game === "game5") {
    renderGame5(game);
  } else if (S.room.game === "game6") {
    renderGame6(game);
  } else if (S.room.game === "game7") {
    renderGame7(game);
  } else if (S.room.game === "game8") {
    renderGame8(game);
  } else if (S.room.game === "game9") {
    renderGame9(game);
  } else if (S.room.game === "game10") {
    renderGame10(game);
  } else if (S.room.game === "game11") {
    renderGame11(game);
  } else if (S.room.game === "game12") {
    G12UI.render(game);
  } else {
    renderGame2(game);
  }
  renderMatchEndBar(game);
}

// 所有遊戲結算畫面：房主「再來一場」；有多個模式嘅遊戲另外有「返回房間」改模式。
// 原本已經有自己再玩掣嘅遊戲（2、6、7、8、9）唔再重複加「再來一場」。
const MATCH_HAS_OWN_RESTART = ["game2", "game6", "game7", "game8", "game9", "game10", "game11"];
const MATCH_MULTI_MODE = ["game2", "game5", "game6", "game8"];

function renderMatchEndBar(game) {
  const panel = $("#gamePanel");
  if (!panel) return;
  const over = game && (game.phase === "gameover" || game.phase === "final");
  const old = $("#matchEndBar");
  if (!over) { old?.remove(); return; }
  if (old) return;

  const gm = S.room.game;
  const isHost = S.room.hostId === S.playerId;
  const needRestart = !MATCH_HAS_OWN_RESTART.includes(gm);
  const needLobby = MATCH_MULTI_MODE.includes(gm);
  if (!needRestart && !needLobby) return;

  let inner = "";
  if (isHost) {
    inner = `
      ${needRestart ? `<button type="button" class="btn btn-yellow" onclick="matchRestart()">${lz("再來一場", "再來一場")}</button>` : ""}
      ${needLobby ? `<button type="button" class="btn btn-outline" onclick="matchLobby()">${lz("返回房間（轉模式）", "返回房間（切換模式）")}</button>` : ""}
    `;
  } else if (needRestart) {
    inner = `<p class="notice">${lz("等房主決定再來一場定返回房間", "等待房主決定再來一場或返回房間")}</p>`;
  }
  if (!inner.trim()) return;

  const bar = document.createElement("div");
  bar.id = "matchEndBar";
  bar.className = "match-end-bar";
  bar.innerHTML = inner;
  panel.appendChild(bar);
}

window.matchRestart = async () => {
  const ok = await askConfirm(lz("用同一個設定再來一場？", "使用相同設定再來一場？"));
  if (!ok) return;
  send({ type: "game:restart" });
};

window.matchLobby = async () => {
  const ok = await askConfirm(lz("返回房間？可以轉模式同改設定，大家要重新撳準備。", "返回房間？可以切換模式與更改設定，大家需要重新按準備。"));
  if (!ok) return;
  send({ type: "game:lobby" });
};

const SFX_QUIET_PHASES = ["intro", "chat", "reveal", "result", "boom", "roundover", "gameover", "final"];

function startTimer(element, endsAt) {
  clearInterval(S.timer);

  if (!element || !endsAt) return;

  // 圓形倒數：第一次見到呢個 endsAt 時嘅剩餘時間當做總長，重畫畫面都唔會由頭開始。
  S.timerTotals = S.timerTotals || {};
  if (!S.timerTotals[endsAt]) {
    S.timerTotals[endsAt] = Math.max(1000, endsAt - Date.now());
  }
  const total = S.timerTotals[endsAt];
  const C = 163.4;

  element.classList.add("timer-ring");
  element.innerHTML = `
    <svg viewBox="0 0 64 64" aria-hidden="true">
      <circle class="tr-track" cx="32" cy="32" r="26"></circle>
      <circle class="tr-bar" cx="32" cy="32" r="26" stroke-dasharray="${C}" transform="rotate(-90 32 32)"></circle>
    </svg>
    <span class="tr-num"></span>
  `;
  const bar = element.querySelector(".tr-bar");
  const num = element.querySelector(".tr-num");

  const update = () => {
    const remaining =
      Math.max(0, endsAt - Date.now());

    num.textContent = String(Math.ceil(remaining / 1000));
    // 倒數音效：淨係玩家要做嘢嘅階段先滴答（揭曉／結果畫面嘅自動倒數唔響）
    if (!SFX_QUIET_PHASES.includes(S.room?.gameState?.phase)) window.SFX?.onTimer(endsAt, remaining);
    bar.setAttribute("stroke-dashoffset", String(C * (1 - Math.min(1, remaining / total))));
    element.setAttribute("aria-label", lz(`剩低 ${Math.ceil(remaining / 1000)} 秒`, `剩餘 ${Math.ceil(remaining / 1000)} 秒`));
  };

  update();

  S.timer = setInterval(
    update,
    100
  );
}

/* =========================
   Game 1
========================= */

function categoryTagHtml(category) {
  if (!category) return "";
  return `<div class="q-tag" style="color:${categoryColor(category)}">#${esc(roomCategoryLabel(category))}</div>`;
}

function renderGame1(game) {

if (game.phase === "final") {
  renderGame1Final(game);
  return;
}

if (game.phase === "intro") {
  $("#gamePanel").innerHTML = `
    <div class="game-intro">
      <div class="eyebrow">
        ROUND ${game.round}${game.totalRounds ? ` / ${game.totalRounds}` : ""}
      </div>

      <h2>
        遊戲準備開始！
      </h2>

      <p>
        ${lz("準備揀你嘅答案", "準備選擇你的答案")}
      </p>
    </div>
  `;

  clearInterval(S.timer);

  return;
}

  if (game.phase === "vote") {

    const votes =
      game.votes || {};

    const myVote =
  S.myVote !== undefined
    ? S.myVote
    : (
        game.myVote !== null &&
        game.myVote !== undefined
          ? Number(game.myVote)
          : undefined
      );

    $("#gamePanel").innerHTML = `
      <div
        class="row"
        style="justify-content:space-between;align-items:end"
      >
        <div>
          <div class="eyebrow">
            ROUND ${game.round}${game.totalRounds ? ` / ${game.totalRounds}` : ""}
          </div>

          <h2 class="title">
            心有靈犀<br>
            <span>一點通</span>
          </h2>
        </div>

        <div
          id="time"
          class="timer"
        ></div>
      </div>

      <div class="question">
        ${esc(
          game.question.question
        )}
      </div>

      ${categoryTagHtml(game.question.category)}

      <div class="answers">
        ${
          game.question.options
            .map(
              (option, index) => `
                <button
  class="answer ${
    myVote === index
      ? "selected"
      : ""
  }"
  ${
    myVote !== undefined
      ? "disabled"
      : ""
  }
  onclick="vote1(${index})"
>
                  ${
                    String.fromCharCode(
                      65 + index
                    )
                  }
                  ·
                  ${esc(option)}
                </button>
              `
            )
            .join("")
        }
      </div>

      <p class="notice">
        ${Math.round((game.voteMs || 10000) / 1000)} 秒投票。
        ${
          myVote !== undefined
            ? lz("你已經投咗。", "你已經投票了。")
            : "每人一票。"
        }
      </p>
    `;

    startTimer(
      $("#time"),
      game.endsAt
    );

    return;
  }

  const counts =
    game.votes || [0, 0];

  $("#gamePanel").innerHTML = `
    <div
      class="row"
      style="justify-content:space-between;align-items:end"
    >
      <div>
        <div class="eyebrow">
          RESULT · ROUND ${game.round}${game.totalRounds ? ` / ${game.totalRounds}` : ""}
        </div>

        <h2 class="title">
          WHAT DID<br>
          <span>EVERYONE CHOOSE?</span>
        </h2>
      </div>

      <div
        id="time"
        class="timer ${game.paused ? "hidden" : ""}"
      ></div>
    </div>

    <div class="question">
      ${esc(
        game.question.question
      )}
    </div>

    ${categoryTagHtml(game.question.category)}

    <div class="bars">
  ${[0, 1]
    .map((index) => {
      const count = counts[index] || 0;
      const maxCount = Math.max(
        counts[0] || 0,
        counts[1] || 0,
        1
      );

      const width =
        count === 0
          ? 0
          : Math.max(
              10,
              (count / maxCount) * 100
            );

      const voters =
        game.voters?.[index] || [];

      const isMajority =
        game.winner === index;

      return `
        <div class="vote-result-row">
          <div class="vote-result-head">
            <strong>
              ${String.fromCharCode(65 + index)} · ${esc(game.question.options[index])}
            </strong>

            <strong>
              ${count} 票
            </strong>
          </div>

          <div class="vote-result-bar">
            <div
              class="vote-result-fill ${
                isMajority ? "majority" : ""
              }"
              style="width:${width}%"
            ></div>
          </div>

          <div class="vote-result-names">
            ${
              voters.length
                ? voters
                    .map(
                      (name) =>
                        `<span>${esc(name)}</span>`
                    )
                    .join("、")
                : lz("冇人揀呢個", "沒有人選這個")
            }
          </div>
        </div>
      `;
    })
    .join("")}
</div>

    ${g1ResultBoxHtml(game, counts)}

    <div style="height:16px"></div>

    ${g1NextControlsHtml(game)}
  `;

  if (!game.paused && game.endsAt) {
    startTimer($("#time"), game.endsAt);
  } else {
    clearInterval(S.timer);
  }
}

// 結果框：全部人揀同一個（至少兩票）就出「全員心有靈犀！」。
function g1ResultBoxHtml(game, counts) {
  const a = counts[0] || 0;
  const b = counts[1] || 0;
  const optionText = (i) => `${String.fromCharCode(65 + i)} · ${esc(game.question.options[i])}`;

  if (game.winner === null) {
    return `<div class="status">${lz("今題打和。", "這題平手。")}</div>`;
  }

  if (a + b >= 2 && (a === 0 || b === 0)) {
    return `
      <div class="result g1-unanimous">
        <div class="g1-unanimous-title">全員心有靈犀！</div>
        ${lz("全部人都揀咗：", "所有人都選了：")}${optionText(game.winner)}
      </div>
    `;
  }

  return `<div class="result">${lz("多數揀咗：", "多數人選了：")}${optionText(game.winner)}</div>`;
}

// 結果頁：5 秒自動入下一題；房主可以暫停（冇時限），撳「繼續」即刻入下一題。
function g1NextControlsHtml(game) {
  const isHost = S.room.hostId === S.playerId;
  const isLast = !!game.totalRounds && game.round >= game.totalRounds;
  const seconds = Math.max(0, Math.ceil(((game.endsAt || 0) - Date.now()) / 1000));

  const notice = game.paused
    ? lz("房主暫停咗，傾吓先。", "房主暫停了，大家先聊一下。")
    : isLast
    ? lz("最後一題完咗，倒數完就睇結算。", "最後一題結束，倒數完畢後查看結算。")
    : lz("倒數完自動入下一題。", "倒數完畢後自動進入下一題。");

  const hostButtons = isHost
    ? `
      <div class="row" style="margin-top:10px">
        ${
          game.paused
            ? `<button class="btn btn-yellow" onclick="next1()">${lz("繼續", "繼續")}</button>`
            : `<button class="btn btn-yellow" onclick="pause1()">${lz("暫停", "暫停")}</button>`
        }
        <button class="btn btn-outline" onclick="finish1()">
          ${lz("結束並睇結算", "結束並查看結算")}
        </button>
      </div>
    `
    : "";

  return `
    ${hostButtons}
    <p class="notice ${game.paused ? "g1-paused-note" : ""}">${notice}</p>
  `;
}

window.vote1 = async (index) => {
  const ok = await askConfirm(
    lz("肯定投呢個？", "確定投這個？")
  );

  if (!ok) return;

  S.myVote = index;
  renderGame();

  send({
    type: "g1:vote",
    option: index
  });
};

window.next1 = () => {
  send({
    type: "g1:next"
  });
};

window.pause1 = () => {
  send({
    type: "g1:pause"
  });
};

window.finish1 = async () => {
  // 結果頁倒數緊嘅話先暫停，唔係確認框未撳完就已經入咗下一題。
  const g = S.room?.gameState;
  if (g?.phase === "chat" && !g.paused) send({ type: "g1:pause" });

  const ok = await askConfirm(
    lz("結束呢輪，同大家睇結算？", "結束這一輪，和大家查看結算？")
  );

  if (!ok) return;

  send({
    type: "g1:finish"
  });
};

window.selectPair1 = (index) => {
  S.g1SelectedPair = index;
  renderGame();
};

/* =========================
   Game 1 · 結算
========================= */

function renderGame1Final(game) {
  const results = game.results || { totalRounds: 0, pairs: [] };
  const pairs = results.pairs || [];

  if (!pairs.length) {
    $("#gamePanel").innerHTML = `
      <div class="eyebrow">
        RESULT · 心有靈犀指數
      </div>

      <h2 class="title">
        ${lz("仲未夠數據", "數據還不夠")}<br>
        <span>${lz("計唔到默契指數", "無法計算默契指數")}</span>
      </h2>

      <p class="notice">
        ${lz("要至少一條題目入面有兩位玩家都投咗票，先可以計算。", "至少要有一題有兩位玩家都投了票，才可以計算。")}
      </p>

      ${
        S.room.hostId === S.playerId
          ? `<button class="btn btn-yellow" onclick="next1()">${lz("再嚟一題", "再來一題")}</button>`
          : ""
      }
    `;
    return;
  }

  const selectedIndex =
    S.g1SelectedPair !== undefined && pairs[S.g1SelectedPair]
      ? S.g1SelectedPair
      : 0;

  const selectedPair = pairs[selectedIndex];

  const catRows = Object.entries(selectedPair.byCategory)
    .sort((a, b) => b[1].rate - a[1].rate)
    .map(([cat, stat]) =>
      barRowHtml(roomCategoryLabel(cat), stat.rate, `${stat.match}/${stat.shared}`, false, categoryColor(cat))
    )
    .join("");

  const radar = radarChartHtml(selectedPair.byCategory);

  const pairChips = pairs
    .map((p, index) => `
      <button
        type="button"
        class="filter-chip ${index === selectedIndex ? "active" : ""}"
        onclick="selectPair1(${index})"
      >
        ${esc(p.aName)} × ${esc(p.bName)} · ${p.rate}%
      </button>
    `)
    .join("");

  const leaderboardRows = pairs
    .map((p) =>
      barRowHtml(
        `${p.aName} × ${p.bName}`,
        p.rate,
        `${p.match}/${p.shared}`,
        p === pairs[0]
      )
    )
    .join("");

  $("#gamePanel").innerHTML = `
    <div class="eyebrow">
      RESULT · 心有靈犀指數
    </div>

    <h2 class="title">
      ${lz("全場最有默契：", "全場最有默契：")}<br>
      <span>${esc(pairs[0].aName)} × ${esc(pairs[0].bName)}</span>
    </h2>

    <div class="result">
      ${pairs[0].rate}% ${lz("一致", "一致")}（${pairs[0].match}/${pairs[0].shared} ${lz("題", "題")}）
    </div>

    <p class="notice">
      ${lz(
        `得兩個選項嘅題目，亂咁揀都有 5 成機會啱，所以 5 成以上先算真係夾。
      一齊玩過嘅題越多，個數字就越準。（呢局一共問咗 ${results.totalRounds} 題）`,
        `只有兩個選項的題目，隨便選也有五成機會相同，所以五成以上才算真的有默契。
      一起玩過的題目越多，這個數字就越準確。（這局一共問了 ${results.totalRounds} 題）`
      )}
    </p>

    <div style="height:18px"></div>

    <div class="eyebrow">
      ${lz("揀一對玩家睇佢哋嘅分類細節", "選擇一對玩家查看他們的分類細節")}
    </div>

    <div class="filter-box" style="margin-top:8px">
      ${pairChips}
    </div>

    <div style="height:10px"></div>

    ${radar ? `<div style="margin:8px 0">${radar}</div>` : ""}

    <div class="bars">
      ${catRows}
    </div>

    <div style="height:24px"></div>

    <div class="eyebrow">
      ${lz("全部組合排名", "全部組合排名")}
    </div>

    <div class="bars" style="margin-top:8px">
      ${leaderboardRows}
    </div>

    ${flourishHtml(results)}

    ${
      S.room.hostId === S.playerId
        ? `
          <div style="height:16px"></div>
          <button class="btn btn-yellow" onclick="next1()">${lz("再嚟一題", "再來一題")}</button>
        `
        : ""
    }
  `;
}

function flourishHtml(results) {
  const maverick = results.maverick;
  const divisive = results.mostDivisive;
  const soulmates = results.soulmates;

  if (!maverick && !divisive && !soulmates) return "";

  const cards = `
    ${
      maverick
        ? `
          <div class="role-card">
            🎭 ${lz("特立獨行獎", "特立獨行獎")}
            <div class="title" style="font-size:22px;margin:6px 0 4px">${esc(maverick.name)}</div>
            ${maverick.count} / ${maverick.totalRounds} ${lz("題同全場多數意見唔同", "題與全場多數意見不同")}（${maverick.rate}%）
          </div>
        `
        : ""
    }
    ${
      divisive
        ? `
          <div class="role-card bluffer">
            💥 ${lz("全場最撕裂一題", "全場最分歧的一題")}
            <div class="title" style="font-size:20px;margin:6px 0 4px">${esc(divisive.question)}</div>
            ${esc(divisive.options?.[0] || "選項A")} ${divisive.countA} 票　vs　${esc(divisive.options?.[1] || "選項B")} ${divisive.countB} 票
          </div>
        `
        : ""
    }
  `;

  const soulmateRows = (soulmates || [])
    .map((s) => barRowHtml(lz(`${s.name} 嘅拍檔`, `${s.name} 的搭檔`), s.rate, s.partnerName, false))
    .join("");

  return `
    <div style="height:24px"></div>
    <div class="eyebrow">花絮</div>

    ${
      cards.trim()
        ? `<div class="choice-grid" style="margin-top:8px">${cards}</div>`
        : ""
    }

    ${
      soulmateRows
        ? `
          <div style="height:16px"></div>
          <div class="eyebrow">${lz("你嘅心有靈犀拍檔", "你的心有靈犀搭檔")}</div>
          <div class="bars" style="margin-top:8px">${soulmateRows}</div>
        `
        : ""
    }
  `;
}

function barRowHtml(label, rate, fraction, highlight, color) {
  return `
    <div class="vote-result-row">
      <div class="vote-result-head">
        <strong>${esc(label)}</strong>
        <strong>${rate}%　·　${esc(fraction)}</strong>
      </div>

      <div class="vote-result-bar">
        <div
          class="vote-result-fill ${highlight ? "majority" : ""}"
          style="width:${Math.max(rate, 3)}%${color ? `;background:${color}` : ""}"
        ></div>
      </div>
    </div>
  `;
}

// 分類細節嘅雷達圖：8條分類（或者有幾多條算幾多條）做幾隻角，
// match% 做半徑，連成一個多邊形。每隻角嘅標籤用返嗰分類自己嘅顏色。
// 少於3條分類冚埋都畫唔成一個像樣嘅形狀，呢種情況由 caller 揀返用返長條圖。
function radarChartHtml(byCategory) {
  const cats = CATEGORY_ORDER.filter((c) => byCategory[c]);

  if (cats.length < 3) return "";

  // 幾個數字keep到分類標籤（最長5隻字）連埋百分比都唔會伸出SVG範圍以外，
  // 唔係嘅話標籤會被SVG自己嘅viewBox裁走一截，CSS scale落嚟都救唔返。
  const svgW = 480;
  const svgH = 440;
  const cx = svgW / 2;
  const cy = svgH / 2 - 10;
  const maxR = 88;
  const n = cats.length;
  const angleStep = (Math.PI * 2) / n;

  const pointFor = (i, rate) => {
    const angle = -Math.PI / 2 + i * angleStep;
    const r = (rate / 100) * maxR;
    return [cx + r * Math.cos(angle), cy + r * Math.sin(angle)];
  };

  const ringPoints = (frac) =>
    cats
      .map((_, i) => {
        const angle = -Math.PI / 2 + i * angleStep;
        const r = frac * maxR;
        return `${cx + r * Math.cos(angle)},${cy + r * Math.sin(angle)}`;
      })
      .join(" ");

  const dataPoints = cats.map((c, i) => pointFor(i, byCategory[c].rate));
  const dataPolyStr = dataPoints.map((p) => p.join(",")).join(" ");

  let svg = `<svg viewBox="0 0 ${svgW} ${svgH}" style="width:100%;max-width:400px;display:block;margin:0 auto">`;

  [0.25, 0.5, 0.75, 1].forEach((f) => {
    svg += `<polygon points="${ringPoints(f)}" fill="none" stroke="#e2e4ea" stroke-width="1"/>`;
  });

  cats.forEach((c, i) => {
    const [x, y] = pointFor(i, 100);
    svg += `<line x1="${cx}" y1="${cy}" x2="${x}" y2="${y}" stroke="#e2e4ea" stroke-width="1"/>`;
  });

  svg += `<polygon points="${dataPolyStr}" fill="#929FC1" fill-opacity="0.35" stroke="#68779f" stroke-width="2.5"/>`;

  cats.forEach((c, i) => {
    const [x, y] = dataPoints[i];
    svg += `<circle cx="${x}" cy="${y}" r="4.5" fill="${categoryColor(c)}" stroke="#fff" stroke-width="1.5"/>`;
  });

  cats.forEach((c, i) => {
    const angle = -Math.PI / 2 + i * angleStep;
    const cosA = Math.cos(angle);
    const lx = cx + (maxR + 42) * cosA;
    const ly = cy + (maxR + 42) * Math.sin(angle);
    const anchor = cosA > 0.35 ? "start" : cosA < -0.35 ? "end" : "middle";
    const color = categoryColor(c);
    const rate = byCategory[c].rate;

    svg += `
      <text x="${lx}" y="${ly - 4}" text-anchor="${anchor}" font-size="11" font-weight="900" fill="${color}">${esc(roomCategoryLabel(c))}</text>
      <text x="${lx}" y="${ly + 10}" text-anchor="${anchor}" font-size="10" font-weight="700" fill="${color}" opacity="0.75">${rate}%</text>
    `;
  });

  svg += `</svg>`;

  return svg;
}

/* =========================
   Game 2
========================= */

function roleBlock() {
  if (!S.role) return "";

  const label =
    S.role === "judge"
      ? lz("諗樣（公開）", "猜題者（公開）")
      : S.role === "truth"
        ? lz("老實人", "老實人")
        : "9upper";

  return `
    <div
      class="role ${S.role}"
    >
      <div class="eyebrow">
        YOUR ROLE
      </div>

      <strong
        style="font:700 30px 'Fredoka'"
      >
        ${label}
      </strong>

      ${
        S.explanation
          ? `
            <p>
              <b>${lz("正確解釋：", "正確解釋：")}</b>
              ${esc(S.explanation)}
            </p>
          `
          : ""
      }
    </div>
  `;
}

function renderGame2(game) {
  if (game.phase === "gameover") {
    const ranking = [...(S.room.players || [])].sort((a, b) => (b.score || 0) - (a.score || 0));
    const isHost = S.room.hostId === S.playerId;
    $("#gamePanel").innerHTML = `
      <div class="eyebrow">GAME OVER · ${game.round} ROUNDS</div>
      <h2 class="title">瞎掰王<br><span>${lz("最終排名", "最終排名")}</span></h2>
      <div class="g6-rank">
        ${ranking.map((p, i) => `
          <div class="g6-rank-row ${i === 0 ? "first" : ""} ${p.id === S.playerId ? "me" : ""}">
            <span>${i + 1} · ${esc(p.nickname)}</span><b>${p.score || 0}</b>
          </div>
        `).join("")}
      </div>
      <div class="g6-end-actions">
        ${isHost ? `<button type="button" class="btn btn-yellow" onclick="restart2()">${lz("再玩一局", "再玩一局")}</button>` : `<p class="notice">${lz("等房主決定再玩一局定散 Band", "等房主決定要再玩一局還是解散")}</p>`}
        <button type="button" class="btn btn-outline" onclick="leaveRoom()">${lz("返大廳", "回大廳")}</button>
      </div>
    `;
    clearInterval(S.timer);
    return;
  }

  let html = `
    <div
      class="row"
      style="justify-content:space-between;align-items:end"
    >
      <div>
        <div class="eyebrow">
          9UPPER · ROUND ${game.round} / ${game.totalRounds}
        </div>

        <h2 class="title">
          瞎掰王<br>
          <span>
            ${esc(game.term || "")}
          </span>
        </h2>
      </div>

      ${
        game.endsAt
          ? `
            <div
              id="time"
              class="timer"
            ></div>
          `
          : ""
      }
    </div>

    ${roleBlock()}
  `;

  if (game.phase === "prep") {
    const myReady = !!game.myPrepReady;

    html += `
      <div class="status">
        ${lz("睇題目 30 秒。只有老實人收到正確解釋。", "看題目 30 秒。只有老實人會收到正確解釋。")}
      </div>

      <div style="margin-top:15px;display:flex;gap:10px;flex-wrap:wrap;align-items:center">
        <button
          id="prepReadyBtn"
          class="btn ${myReady ? "btn-green" : "btn-ready"}"
          ${myReady ? "disabled" : ""}
          onclick="ready2()"
        >
          ${myReady ? "✓ Ready" : lz("準備好", "準備好了")}
        </button>

        <span class="notice">
          ${game.prepReadyCount || 0}/${game.prepTotal || 0} ${lz("人準備好，全部準備好就唔使等夠 30 秒。", "人準備好，全部準備好就不必等滿 30 秒。")}
        </span>
      </div>
    `;
  }

  if (game.phase === "picking") {
    const isJudge = game.judgeId === S.playerId;
    const left = (game.candidates || []).length;

    html += `
      <div
        class="eyebrow"
        style="margin-top:18px"
      >
        WHO SPEAKS NEXT
      </div>

      ${
        isJudge
          ? `
            <div class="status">
              ${lz("10 秒內揀下一位發言。唔揀就隨機。", "請在 10 秒內選出下一位發言者，不選就隨機。")}
            </div>

            <div class="choice-grid">
              ${
                (game.candidates || [])
                  .map(
                    (player) => `
                      <button
                        class="choice"
                        onclick="pick2('${player.id}')"
                      >
                        ${esc(player.nickname)}
                      </button>
                    `
                  )
                  .join("")
              }
            </div>
          `
          : `
            <div class="status">
              ${lz(`諗樣揀緊下一位發言（仲有 ${left} 位未講）。`, `猜題者正在選下一位發言者（還有 ${left} 位未發言）。`)}
            </div>
          `
      }
    `;
  }
    if (game.phase === "speaking") {
    const active =
      S.room.players.find(
        (player) =>
          player.id ===
          game.currentPlayerId
      );

    const mine =
      game.currentPlayerId ===
      S.playerId;

    html += `
      <div class="status">
        ${lz("而家發言：", "目前發言：")}
        <b>
          ${esc(
            active?.nickname || ""
          )}
        </b>

        ${
          mine
            ? lz(" · 輪到你喇，30 秒。", " · 輪到你了，30 秒。")
            : ""
        }

        <span class="muted">
          （${(game.spokenIds || []).length}/${(game.order || []).length} ${lz("已發言", "已發言")}）
        </span>
      </div>

      ${
        S.room.g2Settings?.mode === "offline"
          ? `<p class="notice" style="margin-top:12px">
              線下版：${mine ? "輪到你當面講解釋，講完可以撳「講完」。" : "請聽佢當面講解釋。"}計時完會自動輪到下一位。
            </p>
            ${mine ? `<button class="btn btn-dark" style="margin-top:12px" onclick="done2()">講完</button>` : ""}`
          : `
      <div
        id="chatBox"
        class="chat"
      >
        ${renderChatHtml()}
      </div>

      <div
        class="row"
        style="margin-top:10px"
      >
        <input
          id="chat2"
          ${
            mine
              ? ""
              : "disabled"
          }
          placeholder="${
            mine
              ? lz("打你嘅解釋…", "輸入你的解釋…")
              : lz("等緊發言…", "等待發言中…")
          }"
        >

        <button
          id="chat2Send"
          class="btn btn-send"
          disabled
          onclick="chat2()"
        >
          SEND
        </button>
      </div>`
      }
    `;

    const chatInput = $("#chat2");
    const chatSend = $("#chat2Send");

    if (chatInput && chatSend) {
      const updateSendButton = () => {
        const hasText =
          chatInput.value.trim().length > 0;

        chatSend.disabled =
          !mine || !hasText;

        chatSend.classList.toggle(
          "ready",
          mine && hasText
        );
      };

      chatInput.addEventListener(
        "input",
        updateSendButton
      );

      updateSendButton();
    }

    scrollChat();
  }

  if (game.phase === "judge") {

    const isJudge =
      game.judgeId ===
      S.playerId;

    html += `
      <div
        class="eyebrow"
        style="margin-top:18px"
      >
        WHO IS THE ${lz("老實人", "老實人")}
      </div>

      ${
        isJudge
          ? `
            <div class="status">
              ${lz("2 分鐘內揀出你認為嘅老實人。唔揀就隨機。", "請在 2 分鐘內選出你認為的老實人，不選就隨機。")}
            </div>

            <div class="choice-grid">
              ${
                (game.choices || [])
                  .map(
                    (player) => `
                      <button
                        class="choice"
                        onclick="judge2('${player.id}')"
                      >
                        ${esc(
                          player.nickname
                        )}
                      </button>
                    `
                  )
                  .join("")
              }
            </div>
          `
          : `
            <div class="status">
              ${lz("諗樣有 2 分鐘揀出老實人。", "猜題者有 2 分鐘選出老實人。")}
            </div>
          `
      }
    `;
  }

  if (game.phase === "result") {

    html += `
      <div class="result">
        ${
          game.correct
            ? lz("✅ 諗樣估中咗！", "✅ 猜題者猜對了！")
            : lz("❌ 諗樣估錯咗！", "❌ 猜題者猜錯了！")
        }
      </div>

      <p class="notice">
        ${lz("真正嘅老實人：", "真正的老實人：")}
        <b>
          ${esc(
            game.truthNickname
          )}
        </b>
        <br>

        ${lz("正確解釋：", "正確解釋：")}
        ${esc(
          game.correctExplanation
        )}
      </p>

      ${
        S.room.hostId ===
        S.playerId
          ? `
            <button
              class="btn yellow"
              style="margin-top:15px"
              onclick="next2()"
            >
              ${game.round >= game.totalRounds ? lz("睇最終結果", "查看最終結果") : "NEXT ROUND"}
            </button>
          `
          : ""
      }
    `;
  }

  $("#gamePanel").innerHTML = html;

  if (game.endsAt) {
    startTimer(
      $("#time"),
      game.endsAt
    );
  }
}

window.chat2 = () => {
  const input = $("#chat2");
  const button = $("#chat2Send");

  if (!input) return;

  const text =
    input.value.trim();

  if (!text) return;

  send({
    type: "g2:chat",
    text
  });

  input.value = "";

  if (button) {
    button.disabled = true;
    button.classList.remove("ready");
  }
};

window.done2 = () => {
  send({ type: "g2:done" });
};

window.ready2 = () => {
  send({
    type: "g2:ready"
  });
};

window.pick2 = (targetId) => {
  send({
    type: "g2:pick",
    targetId
  });
};

window.judge2 = (targetId) => {
  send({
    type: "g2:judge",
    targetId
  });
};

window.next2 = () => {
  send({
    type: "g2:next"
  });
};

/* =========================
   Game 3 · He/She's a 10
========================= */

function renderGame3(game) {
  if (game.phase === "writing") return renderGame3Writing(game);
  if (game.phase === "rating") return renderGame3Rating(game);
  if (game.phase === "reveal") return renderGame3Reveal(game);
  if (game.phase === "gameover") return renderGame3Gameover(game);
}

function renderGame3Writing(game) {
  const renderKey = `writing-${game.round}`;

  // 淨係第一次入呢個phase先重畫成個畫面（等textarea唔會俾其他人交題觸發嘅
  // state 廣播打斷）；之後淨係update進度/timer呢啲細位。
  if (S.g3RenderKey === renderKey && $("#g3AnswerBox")) {
    const counter = $("#g3SubmitCount");
    if (counter) counter.textContent = `${lz("已交", "已提交")}：${game.submittedCount} / ${game.totalToSubmit}`;

    const btn = document.querySelector('[onclick="g3Submit()"]');
    if (btn && game.mySubmitted && btn.dataset.submitted !== "1") {
      btn.dataset.submitted = "1";
      btn.textContent = lz("✓ 你已交題", "✓ 你已提交");
      btn.classList.remove("btn-yellow");
      btn.classList.add("btn-green");
      btn.disabled = true;
    }
    return;
  }
  S.g3RenderKey = renderKey;

  if (game.isRater) {
    $("#gamePanel").innerHTML = `
      <div class="row" style="justify-content:space-between;align-items:end">
        <div>
          <div class="eyebrow">ROUND ${game.round} / ${game.totalRounds}</div>
          <h2 class="title">He/She's<br><span>a 10.</span></h2>
        </div>
        <div id="time" class="timer"></div>
      </div>

      <p class="notice">
        ${lz("今輪你係莊家，唔使寫嘢。等緊其他人交題…", "這一輪你是莊家，不用寫。正在等其他人提交…")}
        <span id="g3SubmitCount">${lz("已交", "已提交")}：${game.submittedCount} / ${game.totalToSubmit}</span>
      </p>
    `;
  } else {
    $("#gamePanel").innerHTML = `
      <div class="row" style="justify-content:space-between;align-items:end">
        <div>
          <div class="eyebrow">ROUND ${game.round} / ${game.totalRounds}</div>
          <h2 class="title">He/She's<br><span>a 10.</span></h2>
        </div>
        <div id="time" class="timer"></div>
      </div>

      <p class="notice">${lz("莊家", "莊家")}：${esc(game.raterNickname)}</p>

      <div class="question">
        ${lz("莊家心水數字係", "莊家心中的數字是")}
        <b class="g3-target">${game.myTarget}</b>
        ${lz("分。寫一句「佢係十分，但係___」，愈貼近呢個分，你嘅分數先會愈高。", "分。寫一句「他是十分，但是___」，越貼近這個分數，你的得分就越高。")}
      </div>

      <div class="answerbox">
        <textarea
          id="g3AnswerBox"
          maxlength="25"
          placeholder="${lz("佢係十分，但係……", "他是十分，但是……")}"
          oninput="g3UpdateCount()"
          ${game.mySubmitted ? "disabled" : ""}
        ></textarea>
      </div>

      <p class="notice">
        <span id="g3SubmitCount">${lz("已交", "已提交")}：${game.submittedCount} / ${game.totalToSubmit}</span>
        ·
        <span id="g3CharCount">0 / 25</span>
      </p>

      <button
        class="btn ${game.mySubmitted ? "btn-green" : "btn-yellow"} wide"
        onclick="g3Submit()"
        data-submitted="${game.mySubmitted ? "1" : "0"}"
        ${game.mySubmitted ? "disabled" : ""}
      >
        ${game.mySubmitted ? lz("✓ 你已交題", "✓ 你已提交") : lz("交題", "提交")}
      </button>
    `;
  }

  if (game.endsAt) startTimer($("#time"), game.endsAt);
}

function g3UpdateCount() {
  const box = $("#g3AnswerBox");
  const el = $("#g3CharCount");
  if (!box || !el) return;
  el.textContent = `${box.value.length} / 25`;
}

window.g3Submit = async () => {
  const btn = document.querySelector('[onclick="g3Submit()"]');

  if (btn?.dataset.submitted === "1") {
    return;
  }

  const box = $("#g3AnswerBox");
  if (!box) return;
  const text = box.value.trim();
  if (!text) return;

  const ok = await askConfirm(
    lz(`確定要交呢句？交咗就唔可以再改：「${text}」`, `確定要提交這句嗎？提交後就不能再修改：「${text}」`)
  );
  if (!ok) return;

  send({ type: "g3:submit", text });
  box.disabled = true;
};

function renderGame3Rating(game) {
  if (!game.isRater) {
    const idx = game.currentRatingIndex ?? 0;

    $("#gamePanel").innerHTML = `
      <div class="eyebrow">ROUND ${game.round} / ${game.totalRounds}</div>
      <h2 class="title">He/She's<br><span>a 10.</span></h2>

      ${
        game.ratingStage === "preview"
          ? `<p class="notice">${lz("莊家未開始評分，投一票你覺得最WTF嗰句：", "莊家還沒開始評分，投票選出你覺得最WTF的一句：")}</p>`
          : `<p class="notice">
              ${lz("莊家", "莊家")} ${esc(game.raterNickname)} ${lz("評緊分……", "正在評分……")} (${idx + 1} / ${game.totalAnswers})
            </p>`
      }

      <div class="answers" style="flex-direction:column;gap:10px">
        ${(game.answers || [])
          .map(
            (text, i) => `
              <div
                class="answerbox"
                style="text-align:left;display:flex;justify-content:space-between;align-items:center;gap:10px;${
                  game.ratingStage === "scoring" && i === idx
                    ? "border:2px solid var(--game-accent,#F2795F)"
                    : ""
                }"
              >
                <span>${esc(text)}</span>
                ${
                  game.ratingStage === "preview"
                    ? `<button
                        class="btn btn-outline"
                        style="padding:6px 10px;font-size:13px;flex-shrink:0;${
                          game.myWtfVote === i
                            ? "background:var(--game-accent);color:#fff;border-color:var(--game-accent)"
                            : ""
                        }"
                        onclick="g3Wtf(${i})"
                      >
                        ${game.myWtfVote === i ? "✓ 最WTF" : lz("投WTF", "投WTF")}
                      </button>`
                    : ""
                }
              </div>
            `
          )
          .join("")}
      </div>
    `;
    return;
  }

  const renderKey = `rating-${game.round}-${game.ratingStage}-${game.currentRatingIndex ?? 0}`;
  if (S.g3RenderKey === renderKey) return;
  S.g3RenderKey = renderKey;

  if (game.ratingStage === "preview") {
    $("#gamePanel").innerHTML = `
      <div class="eyebrow">ROUND ${game.round} / ${game.totalRounds}</div>
      <h2 class="title">${lz("評分時間", "評分時間")}<br><span>${lz("睇晒先評分。", "看完再評分。")}</span></h2>

      <div class="answers" style="flex-direction:column;gap:10px">
        ${(game.answers || [])
          .map(
            (text) => `
              <div class="answerbox" style="text-align:left">
                ${esc(text)}
              </div>
            `
          )
          .join("")}
      </div>

      <button class="btn btn-yellow wide" onclick="g3StartRating()">
        ${lz("開始逐句評分", "開始逐句評分")}
      </button>
    `;
    return;
  }

  // scoring
  const idx = game.currentRatingIndex ?? 0;
  const text = (game.answers || [])[idx] || "";

  $("#gamePanel").innerHTML = `
    <div class="row" style="justify-content:space-between;align-items:end">
      <div>
        <div class="eyebrow">${lz("評分", "評分")} ${idx + 1} / ${game.totalAnswers}</div>
        <h2 class="title">${lz("呢句幾多分？", "這句幾分？")}</h2>
      </div>
      <div id="time" class="timer"></div>
    </div>

    <div class="question">${esc(text)}</div>

    <div class="scorerow" style="display:flex;align-items:center;gap:12px;margin:16px 0">
      <input
        type="range"
        id="g3ScoreRange"
        min="1"
        max="10"
        value="5"
        oninput="document.querySelector('#g3ScorePill').textContent=this.value"
        style="flex:1"
      >
      <span id="g3ScorePill" class="scorepill">5</span>
    </div>

    <button class="btn btn-yellow wide" onclick="g3Score(${idx})">
      ${lz("確認評分", "確認評分")}
    </button>
  `;

  if (game.endsAt) startTimer($("#time"), game.endsAt);
}

window.g3StartRating = () => {
  send({ type: "g3:rating-start" });
};

window.g3Wtf = (index) => {
  send({ type: "g3:wtf", index });
};

window.g3Score = (index) => {
  const range = $("#g3ScoreRange");
  if (!range) return;
  send({ type: "g3:score", index, score: Number(range.value) });
};

function renderGame3Reveal(game) {
  const renderKey = `reveal-${game.round}`;
  if (S.g3RenderKey === renderKey) return;
  S.g3RenderKey = renderKey;

  const results = game.results || [];

  $("#gamePanel").innerHTML = `
    <div class="row" style="justify-content:space-between;align-items:end">
      <div>
        <div class="eyebrow">ROUND ${game.round} / ${game.totalRounds}</div>
        <h2 class="title">${lz("結果", "結果")}<br><span>${lz("揭曉。", "揭曉。")}</span></h2>
      </div>
      <div id="time" class="timer"></div>
    </div>

    <div id="g3ResultsList"></div>

    ${
      game.isFinalRound
        ? `<p class="notice">${lz("最後一round！結算緊……", "最後一回合！正在結算……")}</p>`
        : `<p class="notice">${lz("下一round就快開始……", "下一回合即將開始……")}</p>`
    }
  `;

  if (game.endsAt) startTimer($("#time"), game.endsAt);

  const list = $("#g3ResultsList");

  results.forEach((r, i) => {
    const row = document.createElement("div");
    row.className = "answercard";
    row.innerHTML = `
      <div style="display:flex;align-items:center;gap:12px">
        <div style="flex:1">
          <b>${i === 0 ? "★ " : ""}${esc(r.nickname)}</b>
          ${game.wtfWinnerId === r.playerId ? '<span class="notice" style="margin:0 0 0 6px">🤯 ' + lz("全場最WTF", "全場最WTF") + '</span>' : ""}
          <div class="notice" style="margin:2px 0">${esc(r.text)}</div>
          <div class="notice" style="margin:0">${lz("心水", "目標")} ${r.target} 分 · ${lz("莊家俾", "莊家給")} ${r.score} 分</div>
          <div style="display:flex;gap:8px;margin-top:6px">
            <button
              class="btn btn-outline"
              style="padding:4px 10px;font-size:12px;${r.myReaction === "up" ? "background:var(--game-accent);color:#fff;border-color:var(--game-accent)" : ""}"
              onclick="g3React('${r.playerId}','up')"
            >
              👍 ${r.reactions?.up || 0}
            </button>
            <button
              class="btn btn-outline"
              style="padding:4px 10px;font-size:12px;${r.myReaction === "down" ? "background:var(--game-accent);color:#fff;border-color:var(--game-accent)" : ""}"
              onclick="g3React('${r.playerId}','down')"
            >
              👎 ${r.reactions?.down || 0}
            </button>
          </div>
        </div>
        <div class="slotnum" data-target="${r.roundPoints}" style="
          width:48px;height:48px;border-radius:12px;background:var(--yellow);
          display:flex;align-items:center;justify-content:center;
          font-weight:800;font-size:20px;flex-shrink:0;
        ">–</div>
      </div>
    `;
    list.appendChild(row);
  });

  document.querySelectorAll("#g3ResultsList .slotnum").forEach((el, idx) => {
    const target = parseInt(el.dataset.target, 10);
    let ticks = 0;
    const maxTicks = 12 + idx * 3;
    const iv = setInterval(() => {
      ticks++;
      if (ticks < maxTicks) {
        el.textContent = "+" + (1 + Math.floor(Math.random() * 10));
      } else {
        el.textContent = "+" + target;
        clearInterval(iv);
      }
    }, 70);
  });
}

window.g3React = (targetPlayerId, reaction) => {
  send({ type: "g3:react", playerId: targetPlayerId, reaction });
};

function renderGame3Gameover(game) {
  const renderKey = "gameover";
  if (S.g3RenderKey === renderKey) return;
  S.g3RenderKey = renderKey;

  const ranking = game.finalRanking || [];
  const history = game.history || [];
  const champion = game.champion;
  const wtfChampion = game.wtfChampion;

  S.g3HistoryIndex = history.length ? history.length - 1 : 0;

  $("#gamePanel").innerHTML = `
    <div class="eyebrow">GAME OVER</div>
    <h2 class="title">${lz("結算", "結算")}<br><span>He/She's a 10.</span></h2>

    ${
      champion
        ? `<div class="question" style="text-align:center">
            <div style="font-size:13px;opacity:.85">${lz("十分知己", "十分知己")}</div>
            <div style="font-family:'Fredoka';font-size:28px">${esc(champion.nickname)}</div>
            <div style="font-size:13px;opacity:.85">${lz("總分", "總分")} ${champion.score} 分</div>
          </div>`
        : ""
    }

    <div class="answerbox" style="text-align:center;margin-top:10px">
      <div style="font-size:13px;color:var(--game-accent)">${lz("全場最WTF", "全場最WTF")}</div>
      ${
        wtfChampion
          ? `<div style="font-family:'Fredoka';font-size:22px">${esc(wtfChampion.nickname)}</div>
             <div class="notice" style="margin:0">${lz("攞咗", "獲得")} ${wtfChampion.wtfCount} ${lz("次最WTF", "次最WTF")}</div>`
          : `<div class="notice" style="margin:6px 0 0">本局沒人玩WTF</div>`
      }
    </div>

    <div class="players" style="margin-top:16px">
      ${ranking
        .map(
          (r, i) => `
            <div class="player ${i === 0 ? "host" : ""}">
              <div>${i === 0 ? "👑 " : `${i + 1}. `}${esc(r.nickname)}</div>
              <b>${r.score} 分</b>
            </div>
          `
        )
        .join("")}
    </div>

    ${
      history.length
        ? `
          <div class="eyebrow" style="margin-top:20px">${lz("逐ROUND回顧", "逐回合回顧")}</div>

          <div class="tabs" style="margin:8px 0" id="g3HistoryTabs">
            ${history
              .map(
                (h, i) => `
                  <button
                    type="button"
                    class="filter-chip ${i === S.g3HistoryIndex ? "active" : ""}"
                    onclick="g3ShowHistory(${i})"
                  >
                    ROUND ${h.round}
                  </button>
                `
              )
              .join("")}
          </div>

          <div id="g3HistoryDetail"></div>
        `
        : ""
    }
  `;

  if (history.length) {
    S.g3HistoryData = history;
    renderGame3HistoryDetail(S.g3HistoryIndex);
  }
}

function renderGame3HistoryDetail(index) {
  const history = S.g3HistoryData || [];
  const h = history[index];
  const detail = $("#g3HistoryDetail");
  if (!h || !detail) return;

  detail.innerHTML = `
    <p class="notice">${lz("莊家", "莊家")}：${esc(h.raterNickname)} · ${lz("心水數字", "目標數字")} ${h.target} 分</p>

    ${h.results
      .map(
        (r) => `
          <div class="answercard">
            <div style="display:flex;align-items:center;gap:12px">
              <div style="flex:1">
                <b>${esc(r.nickname)}</b>
                ${h.wtfWinnerId === r.playerId ? '<span class="notice" style="margin:0 0 0 6px">🤯 最WTF</span>' : ""}
                <div class="notice" style="margin:2px 0">${esc(r.text)}</div>
                <div class="notice" style="margin:0">
                  ${lz("莊家俾", "莊家給")} ${r.score} 分 · ${lz("貼近度", "貼近度")} +${r.roundPoints}
                  · 👍 ${r.reactions?.up || 0} 👎 ${r.reactions?.down || 0}
                </div>
              </div>
            </div>
          </div>
        `
      )
      .join("")}
  `;
}

window.g3ShowHistory = (index) => {
  S.g3HistoryIndex = index;

  document
    .querySelectorAll("#g3HistoryTabs .filter-chip")
    .forEach((el, i) => el.classList.toggle("active", i === index));

  renderGame3HistoryDetail(index);
};

/* =========================
   Game 4 · 誰最有可能
========================= */

const G4_AVATAR_SHAPES = [
  (c) => `<circle cx="8" cy="8" r="3" fill="${c}"/><circle cx="16" cy="16" r="3" fill="${c}" opacity=".55"/>`,
  (c) => `<path d="M12 2 L14 10 L22 12 L14 14 L12 22 L10 14 L2 12 L10 10 Z" fill="${c}"/>`,
  (c) => `<rect x="5" y="5" width="6" height="6" rx="2" fill="${c}"/><rect x="13" y="13" width="6" height="6" rx="2" fill="${c}" opacity=".55"/>`,
  (c) => `<path d="M12 20C7 16 3 12.5 3 8.8C3 6.4 5 4.5 7.3 4.5C9.1 4.5 10.5 5.6 12 7.2C13.5 5.6 14.9 4.5 16.7 4.5C19 4.5 21 6.4 21 8.8C21 12.5 17 16 12 20Z" fill="${c}"/>`,
  (c) => `<polygon points="12,3 21,20 3,20" fill="${c}"/>`,
  (c) => `<circle cx="12" cy="12" r="8" fill="none" stroke="${c}" stroke-width="3"/>`
];

const G4_AVATAR_COLORS = [
  "#929FC1", "#F2D965", "#004643", "#F2795F",
  "#7B57CE", "#58a04f", "#c46fa3", "#e2884a"
];

function g4AvatarSvg(seat) {
  const shapeFn = G4_AVATAR_SHAPES[(seat || 0) % G4_AVATAR_SHAPES.length];
  const color = G4_AVATAR_COLORS[(seat || 0) % G4_AVATAR_COLORS.length];
  return { svg: shapeFn("#fff"), bg: color };
}

function renderGame4(game) {
  if (game.phase === "voting") return renderGame4Voting(game);
  if (game.phase === "reveal") return renderGame4Reveal(game);
  if (game.phase === "gameover") return renderGame4Gameover(game);
}

function renderGame4Voting(game) {
  // 如果自己已經投咗，就唔重畫成個畫面（避免其他人陸續投票觸發嘅
  // state 廣播打斷咗你嘅畫面），淨係update「已投」人數。
  const renderKey = `g4-voting-${game.round}`;
  if (S.g4RenderKey === renderKey && game.myVote && S.g4RenderedVoted) {
    const counter = $("#g4VotedCount");
    if (counter) counter.textContent = `已投：${game.votedCount} / ${game.totalToVote}`;
    return;
  }
  S.g4RenderKey = renderKey;

  const players = S.room.players || [];
  const voted = !!game.myVote;
  S.g4RenderedVoted = voted;

  const avatarButtons = players.map((p) => {
    const { svg, bg } = g4AvatarSvg(p.seat);
    const isMine = game.myVote === p.id;
    return `
      <button
        type="button"
        class="g4-avatar-btn ${isMine ? "picked" : ""}"
        style="opacity:${p.connected ? "1" : ".45"}"
        onclick="g4Vote('${p.id}', '${esc(p.nickname)}')"
        ${voted ? "disabled" : ""}
      >
        <span class="g4-avatar" style="background:${bg}">
          <svg viewBox="0 0 24 24">${svg}</svg>
          ${isMine ? '<span class="g4-avatar-check">✓</span>' : ""}
        </span>
        <span class="g4-avatar-name">${esc(p.nickname)}</span>
      </button>
    `;
  }).join("");

  $("#gamePanel").innerHTML = `
    <div class="row" style="justify-content:space-between;align-items:end">
      <div>
        <div class="eyebrow">ROUND ${game.round} / ${game.totalRounds}</div>
        <h2 class="title">誰最有<br><span>可能……</span></h2>
      </div>
      <div id="time" class="timer"></div>
    </div>

    <div class="question">${esc(game.question)}</div>

    ${
      voted
        ? `<div class="g4-voted-banner">✓ 你已投票，等緊其他人</div>`
        : `<p class="notice" style="font-weight:800">👇 撳頭像投俾你覺得最似嘅人</p>`
    }

    <div class="g4-avatar-grid">
      ${avatarButtons}
    </div>

    <div class="g4-special-row">
      <button
        type="button"
        class="btn btn-outline g4-special-btn ${game.myVote === "everyone" ? "active" : ""}"
        onclick="g4Vote('everyone', '大家都有可能')"
        ${voted ? "disabled" : ""}
      >
        大家都有可能
      </button>
      <button
        type="button"
        class="btn btn-outline g4-special-btn ${game.myVote === "abstain" ? "active" : ""}"
        onclick="g4Vote('abstain', '棄權')"
        ${voted ? "disabled" : ""}
      >
        棄權
      </button>
    </div>

    <p class="notice" id="g4VotedCount">已投：${game.votedCount} / ${game.totalToVote}</p>
  `;

  if (game.endsAt) startTimer($("#time"), game.endsAt);
}

window.g4Vote = async (target, label) => {
  if (S.g4Voting) return;

  const alreadyVoted = !!S.room?.gameState?.myVote;
  if (alreadyVoted) {
    flash("你已投票！");
    return;
  }

  const special = {
    everyone: "揀「大家都有可能」即係唔投俾任何一個人，呢票會另外計，唔會幫任何人加票。",
    abstain: "揀「棄權」即係呢題你唔投票，結果唔會計你呢票。",
  };
  const ok = await askConfirm(
    `確定要投「${label}」？投咗就唔可以再改。`,
    special[target] ? { sub: special[target] } : {}
  );
  if (!ok) return;

  S.g4Voting = true;
  send({ type: "g4:vote", target });
};

function renderGame4Reveal(game) {
  const renderKey = `g4-reveal-${game.round}`;
  if (S.g4RenderKey === renderKey) return;
  S.g4RenderKey = renderKey;
  S.g4Voting = false;

  const r = game.results || {};
  const tally = r.tally || [];
  const maxCount = Math.max(1, ...tally.map((t) => t.count), r.everyoneCount || 0);
  // 最多票嘅選項（包括「大家都有可能」，同票就一齊）用黃色，其餘灰色
  const topCount = Math.max(0, ...tally.map((t) => t.count), r.everyoneCount || 0);
  const barColor = (count) => (count > 0 && count === topCount ? "var(--yellow)" : "#b8bcc8");

  function voterLine(names) {
    if (!names || !names.length) return "";
    return `<div class="g4-bar-voters">${names.map(esc).join("、")}</div>`;
  }

  const bars = tally.map((t) => {
    const isWinner = t.playerId === r.winnerId;
    return `
    <div class="g4-bar-row-wrap">
      <div class="g4-bar-row">
        <div class="g4-bar-label">${isWinner ? "★ " : ""}${esc(t.nickname)}</div>
        <div class="g4-bar-track">
          <div class="g4-bar-fill" style="width:${(t.count / maxCount) * 100}%;background:${barColor(t.count)}"></div>
        </div>
        <div class="g4-bar-count">${t.count}</div>
      </div>
      ${voterLine(t.voters)}
    </div>
  `;
  }).join("");

  const everyoneRow = r.everyoneCount ? `
    <div class="g4-bar-row-wrap">
      <div class="g4-bar-row">
        <div class="g4-bar-label">${r.everyoneCount === topCount ? "★ " : ""}大家都有可能</div>
        <div class="g4-bar-track">
          <div class="g4-bar-fill" style="width:${(r.everyoneCount / maxCount) * 100}%;background:${barColor(r.everyoneCount)}"></div>
        </div>
        <div class="g4-bar-count">${r.everyoneCount}</div>
      </div>
      ${voterLine(r.everyoneVoters)}
    </div>
  ` : "";

  $("#gamePanel").innerHTML = `
    <div class="row" style="justify-content:space-between;align-items:end">
      <div>
        <div class="eyebrow">ROUND ${game.round} / ${game.totalRounds}</div>
        <h2 class="title">結果<br><span>揭曉。</span></h2>
      </div>
      <div id="time" class="timer"></div>
    </div>

    <div class="question">${esc(game.question)}</div>

    <div class="g4-bar-list">
      ${bars || '<p class="notice">呢輪冇人俾人投中。</p>'}
      ${everyoneRow}
      ${r.abstainCount ? `<p class="notice">棄權：${r.abstainCount} 人</p>` : ""}
    </div>

    <p class="notice">下一round就快開始……</p>
  `;

  if (game.endsAt) startTimer($("#time"), game.endsAt);
}

function renderGame4Gameover(game) {
  const renderKey = "g4-gameover";
  if (S.g4RenderKey === renderKey) return;
  S.g4RenderKey = renderKey;

  const ranking = game.finalRanking || [];
  const champion = game.champion;
  const maxScore = Math.max(1, ...ranking.map((r) => r.score));

  $("#gamePanel").innerHTML = `
    <div class="eyebrow">GAME OVER</div>
    <h2 class="title">結算<br><span>誰最有可能。</span></h2>

    ${champion ? `
      <div class="question" style="text-align:center">
        <div style="font-size:13px;opacity:.85">全場總冠軍</div>
        <div style="font-family:'Fredoka';font-size:26px">${esc(champion.nickname)}</div>
        <div style="font-size:13px;opacity:.85">俾人投中 ${champion.score} 次</div>
      </div>
    ` : ""}

    <div class="g4-bar-list" style="margin-top:16px">
      ${ranking.map((r) => `
        <div class="g4-bar-row">
          <div class="g4-bar-label">${esc(r.nickname)}</div>
          <div class="g4-bar-track">
            <div class="g4-bar-fill" style="width:${(r.score / maxScore) * 100}%;background:var(--game-accent)"></div>
          </div>
          <div class="g4-bar-count">${r.score}</div>
        </div>
      `).join("")}
    </div>

    <div class="eyebrow" style="margin-top:20px">各人嘅代表作</div>
    <div style="margin-top:8px">
      ${ranking.filter((r) => r.signature).map((r) => `
        <div class="answercard">
          <b>${esc(r.nickname)}</b>
          <div class="notice" style="margin:2px 0">${esc(r.signature.question)}</div>
          <div class="notice" style="margin:0">第 ${r.signature.round} round，${r.signature.votes} 票</div>
        </div>
      `).join("") || '<p class="notice">呢局冇乜代表作。</p>'}
    </div>
  `;
}

/* =========================
   Game 5 · 故事接龍
========================= */

function renderGame5(game) {
  if (game.phase === "writing") return renderGame5Writing(game);
  if (game.phase === "gameover") return renderGame5Gameover(game);
}

const G5_DOT_COLORS = [
  "#929FC1", "#F2795F", "#58a04f", "#c46fa3",
  "#e2884a", "#7B57CE", "#004643", "#d16b63"
];

function g5StoryHtml(story) {
  return (story || [])
    .map((s, i) => {
      if (i === 0) {
        return `<span class="g5-story-part">${esc(s.text)}</span>`;
      }
      const color = G5_DOT_COLORS[i % G5_DOT_COLORS.length];
      return `
        <span
          class="g5-story-part g5-story-tap"
          data-author="${esc(s.authorNickname)}"
          onclick="g5ShowAuthor(this)"
        >${esc(s.text)}<span class="g5-story-dot" style="background:${color}"></span></span>
      `;
    })
    .join(" ");
}

window.g5ShowAuthor = (el) => {
  const name = el?.dataset?.author || "";
  if (name) flash(`呢個係 ${name} 寫嘅`);
};

function renderGame5Writing(game) {
  const renderKey = `g5-writing-${game.round}`;
  if (S.g5RenderKey === renderKey) return;
  S.g5RenderKey = renderKey;

  const storyHtml = g5StoryHtml(game.story);

  if (game.isMyTurn) {
    $("#gamePanel").innerHTML = `
      <div class="row" style="justify-content:space-between;align-items:end">
        <div>
          <div class="eyebrow">ROUND ${game.round} / ${game.totalRounds}</div>
          <h2 class="title">輪到<br><span>你接落去。</span></h2>
        </div>
        <div id="time" class="timer"></div>
      </div>

      <div class="question g5-story-box">${storyHtml}</div>

      <div class="answerbox" style="display:flex;align-items:center;gap:8px">
        <input
          id="g5Input"
          type="text"
          maxlength="${game.maxLen}"
          placeholder="${game.mode === "char" ? "打一至幾個字……" : "接一句（最多15字）……"}"
          oninput="g5UpdateCount()"
          style="flex:1;border:none;outline:none;font-size:16px;background:transparent"
        >
        ${
          game.mode === "char"
            ? `
              <button type="button" class="btn btn-outline" style="padding:8px 10px" onclick="g5AddPunct('，')">，</button>
              <button type="button" class="btn btn-outline" style="padding:8px 10px" onclick="g5AddPunct('。')">。</button>
            `
            : ""
        }
      </div>

      <p class="notice"><span id="g5Count">0 / ${game.maxLen}</span></p>

      <button class="btn btn-yellow wide" onclick="g5Submit()">交出去</button>
    `;
  } else {
    $("#gamePanel").innerHTML = `
      <div class="row" style="justify-content:space-between;align-items:end">
        <div>
          <div class="eyebrow">ROUND ${game.round} / ${game.totalRounds}</div>
          <h2 class="title">故事<br><span>接緊龍。</span></h2>
        </div>
        <div id="time" class="timer"></div>
      </div>

      <div class="question g5-story-box">${storyHtml}</div>

      <p class="notice">等緊${esc(game.currentTurnNickname)}接落去……</p>
    `;
  }

  if (game.endsAt) startTimer($("#time"), game.endsAt);
}

function g5UpdateCount() {
  const input = $("#g5Input");
  const el = $("#g5Count");
  if (!input || !el) return;
  el.textContent = `${input.value.length} / ${input.maxLength}`;
}

window.g5AddPunct = (mark) => {
  const input = $("#g5Input");
  if (!input) return;
  if (input.value.length >= input.maxLength) return;
  input.value += mark;
  g5UpdateCount();
};

window.g5Submit = async () => {
  const input = $("#g5Input");
  if (!input) return;
  const text = input.value.trim();
  if (!text) return;

  const ok = await askConfirm(`確定要交「${text}」？交咗就唔可以再改。`);
  if (!ok) return;

  send({ type: "g5:submit", text });
  input.disabled = true;
};

window.g5EndEarly = async () => {
  const ok = await askConfirm("肯定提前結算？故事會就咁停低，之後就唔可以再繼續。");
  if (!ok) return;
  send({ type: "g5:end" });
};

function renderGame5Gameover(game) {
  const renderKey = "g5-gameover";
  if (S.g5RenderKey === renderKey) return;
  S.g5RenderKey = renderKey;

  const storyHtml = g5StoryHtml(game.story);

  $("#gamePanel").innerHTML = `
    <div class="eyebrow">GAME OVER</div>
    <h2 class="title">故事<br><span>完成喇。</span></h2>

    <div class="question g5-story-box">${storyHtml}</div>

    <button
      class="btn btn-outline wide"
      style="margin-top:12px"
      onclick="g5CopyStory()"
    >
      複製成個故事
    </button>
  `;

  S.g5FullStory = game.fullStory || "";
}

window.g5CopyStory = () => {
  if (!S.g5FullStory) return;
  navigator.clipboard?.writeText(S.g5FullStory).then(
    () => flash("已複製到剪貼簿！"),
    () => flash("複製失敗，麻煩自己手動複製。")
  );
};

function chatMsgHtml(message) {
  return `
    <div class="msg">
      <b>
        ${esc(message.nickname)}
      </b>
      ：
      ${esc(message.text)}
    </div>
  `;
}

function renderChatHtml() {
  return S.chat.map(chatMsgHtml).join("");
}

function scrollChat() {
  const box = $("#chatBox");

  if (box) {
    box.scrollTop =
      box.scrollHeight;
  }
}


/* =========================
   房主管理玩家（等候室）：禁言／轉讓房主／移出房間
========================= */

function openHostSheet(pid) {
  const room = S.room;
  const p = room?.players.find((x) => x.id === pid);
  if (!p || room.hostId !== S.playerId) return;

  const muted = (room.roomChat?.muted || []).includes(pid);
  const chatOn = room.roomChat?.enabled !== false;
  const overlay = document.createElement("div");
  overlay.className = "host-sheet-overlay";
  overlay.innerHTML = `
    <div class="host-sheet" role="dialog" aria-label="${esc(p.nickname)}">
      <div class="host-sheet-grip"></div>
      <div class="host-sheet-name">${esc(p.nickname)}${p.connected ? "" : ` <span>(${lz("離線", "離線")})</span>`}</div>
      ${chatOn ? `<button type="button" class="host-sheet-btn" data-act="mute">${muted ? lz("解除禁言", "解除禁言") : lz("禁言", "禁言")}</button>` : ""}
      <button type="button" class="host-sheet-btn" data-act="host" ${p.connected ? "" : "disabled"}>${lz("轉讓房主", "轉讓房主")}</button>
      <button type="button" class="host-sheet-btn danger" data-act="kick">${lz("移出房間", "移出房間")}</button>
      <button type="button" class="host-sheet-cancel" data-act="cancel">取消</button>
    </div>
  `;
  document.body.appendChild(overlay);

  const close = () => overlay.remove();
  overlay.addEventListener("click", async (e) => {
    if (e.target === overlay) return close();
    const btn = e.target.closest("[data-act]");
    if (!btn || btn.disabled) return;
    const act = btn.dataset.act;
    close();
    if (act === "mute") {
      send({ type: "chat:mute", targetId: pid, muted: !muted });
    } else if (act === "host") {
      const ok = await askConfirm(
        lz(`將房主轉畀「${p.nickname}」？`, `將房主轉讓給「${p.nickname}」？`),
        {
          sub: lz(`轉咗之後，開始遊戲、改設定、禁言同移出玩家都由 ${p.nickname} 負責。`,
                  `轉讓後，開始遊戲、修改設定、禁言和移出玩家都由 ${p.nickname} 負責。`),
          yes: lz("轉讓", "轉讓")
        }
      );
      if (ok) send({ type: "host:transfer", targetId: pid });
    } else if (act === "kick") {
      const ok = await askConfirm(
        lz(`確定將「${p.nickname}」移出房間？`, `確定將「${p.nickname}」移出房間？`),
        {
          sub: lz("佢會返去主頁，而且唔可以再入呢間房。", "對方會返回主頁，而且無法再加入此房間。"),
          yes: lz("移出", "移出"),
          danger: true
        }
      );
      if (ok) send({ type: "kick", targetId: pid });
    }
  });
}

// 被房主移出：返主頁之後彈一個提示（跟房間語言）。
function showKickedNotice(zhRoom, code) {
  const overlay = document.createElement("div");
  overlay.className = "confirm-overlay";
  overlay.innerHTML = `
    <div class="confirm-card kicked-card">
      <svg class="kicked-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="M16 17l5-5-5-5"/><path d="M21 12H9"/></svg>
      <h3>${zhRoom ? "你已被房主移出房間" : "你已被房主移出房間"}</h3>
      ${code ? `<p class="confirm-sub">${zhRoom ? "房號" : "房號"} ${esc(code)}</p>` : ""}
      <div class="confirm-actions">
        <button class="btn btn-dark" data-confirm="yes">${zhRoom ? "返回主頁" : "返主頁"}</button>
      </div>
    </div>
  `;
  document.body.appendChild(overlay);
  overlay.querySelector("[data-confirm]").addEventListener("click", () => overlay.remove());
}

function askConfirm(message, opts = {}) {
  return new Promise((resolve) => {
    const overlay = document.createElement("div");

    overlay.className = "confirm-overlay";

    overlay.innerHTML = `
      <div class="confirm-card">
        <div class="eyebrow">
          CONFIRM
        </div>

        <h3>
          ${esc(message)}
        </h3>
        ${opts.sub ? `<p class="confirm-sub">${esc(opts.sub)}</p>` : ""}

        <div class="confirm-actions">
          <button
            class="btn ${opts.danger ? "btn-danger" : "btn-green"}"
            data-confirm="yes"
          >
            ${esc(opts.yes || "是")}
          </button>

          <button
            class="btn btn-outline"
            data-confirm="no"
          >
            取消
          </button>
        </div>
      </div>
    `;

    document.body.appendChild(overlay);

    const finish = (value) => {
      overlay.remove();
      resolve(value);
    };

    overlay
      .querySelector('[data-confirm="yes"]')
      .addEventListener(
        "click",
        () => finish(true)
      );

    overlay
      .querySelector('[data-confirm="no"]')
      .addEventListener(
        "click",
        () => finish(false)
      );
  });
}

/* =========================
   Game 6 · Sync 唔 Sync
   （介面跟房間語言：yue = 香港版廣東話，zh = 台灣版書面語）
========================= */

const G6_TEXT = {
  yue: {
    answerTitle: "諗到咩，打咩！",
    answerSub: "同其他人撞啱同一個字就 Sync 咗",
    yourAnswer: "你嘅答案",
    placeholder: "第一個諗到嘅字",
    limit: "中文最多 7 字 · 英文最多 15 個字元",
    lock: "鎖定答案",
    lockNote: "交咗就唔可以改",
    locked: "已鎖定",
    waitOthers: "等緊其他人交答案……",
    answered: "已作答",
    tooLong: "太長喇：中文最多 7 字，英文最多 15 個字元",
    empty: "打個字先",
    mergeTitle: "有冇答案應該算同一個？",
    mergeHint: "揀兩個你覺得意思一樣嘅答案，再撳「提議合併」。完全相同嘅已經自動歸埋一齊。",
    slotEmpty: "揀答案",
    propose: "提議合併",
    pairQ: "呢兩個答案算唔算同一個？",
    pairNote: "過半數話「算」就會合併",
    picked: "已揀",
    mine: "你嘅答案",
    proposeBy: (n) => `${n} 提議合併`,
    agree: "算同一個",
    disagree: "唔算",
    notEligible: "你今次唔使投",
    youVoted: (v) => (v ? "你投咗：算同一個" : "你投咗：唔算"),
    passed: "✓ 已合併",
    failed: "✗ 唔合併",
    skip: "冇嘢要合併",
    skipped: "你揀咗冇嘢要合併",
    skipCount: (a, b) => `${a} / ${b} 人話冇嘢要合併，全部人撳咗就即刻揭曉`,
    reveal: "揭曉",
    fastest: "最快 SYNC",
    noSync: "今 round 冇人 Sync 到",
    others: "其他答案",
    sec: (t) => `${(t / 1000).toFixed(1)} 秒`,
    slower: "慢咗，冇分",
    later: "第三個或之後，冇分",
    merged: "投票合併",
    sync1: "默契 +1",
    noAnswer: (names) => `冇作答：${names}`,
    nextRound: "準備入下一 round",
    lastRound: "準備結算",
    bestPair: "最 Sync 拍檔：",
    noPair: "今局冇人 Sync 過",
    radarTitle: (n) => `${n} 同邊個最 Sync`,
    radarUnit: "同步 round 數",
    pairRank: "最佳拍檔排名",
    pairCount: (c, r) => `${c} / ${r} round 同步`,
    twoPlayer: (p) => `你哋嘅默契度：${p}%`,
    endedEarly: "房主提前結算",
    again: "再玩一局",
    lobby: "返大廳",
    waitHost: "等房主決定再玩一局定散 Band",
    ranking: "總分",
    attemptPill: (a, m) => `第 ${a} / ${m} 次`,
    historyTitle: "之前估過",
    attemptN: (a) => `第 ${a} 次`,
    successTitle: "恭喜！成功 Sync 到",
    successSub: (a) => `第 ${a} 次就估中`,
    voidTitle: "呢 round 作廢",
    voidSub: (m) => `${m} 次都冇人 Sync 到`,
    nextBtn: "下一 round",
    lastBtn: "睇結算",
    nextWait: (a, b) => `${a} / ${b} 人準備好，全部人撳咗就即刻開始`,
    nextDone: "你準備好喇，等緊其他人",
    capHint: "可以 cap 圖留念",
    fastestTitle: "最快一次 Sync",
    fastestSub: (r, a) => `Round ${r} · 第 ${a} 次`,
    pairPick: "揀一對睇默契",
    axes: ["同步率", "一擊即中", "速度", "得分", "效率"],
    pairRadarTitle: (a, b) => `${a} × ${b} 默契雷達`,
    roundsUnit: "round",
    logTitle: "睇返紀錄",
    logHint: "撳每個 round 睇返大家估過咩",
    logRound: (r) => `Round ${r}`,
    logSuccess: (a) => `第 ${a} 次 Sync 到`,
    logVoid: "作廢",
    allSync: "全部人都算 Sync",
    allSyncQ: "全部答案算同一個？",
    allSyncHint: "大家寫得好接近？一鍵提議全部合併",
    roundRecord: "呢輪紀錄"
  },
  zh: {
    answerTitle: "想到什麼，就打什麼！",
    answerSub: "和其他人寫出同一個詞就 Sync 了",
    yourAnswer: "你的答案",
    placeholder: "第一個想到的詞",
    limit: "中文最多 7 字 · 英文最多 15 個字元",
    lock: "鎖定答案",
    lockNote: "送出後就不能修改",
    locked: "已鎖定",
    waitOthers: "等待其他人送出答案……",
    answered: "已作答",
    tooLong: "太長了：中文最多 7 字，英文最多 15 個字元",
    empty: "請先輸入",
    mergeTitle: "有沒有答案應該算同一個？",
    mergeHint: "選兩個你覺得意思相同的答案，再按「提議合併」。完全相同的已自動歸在一起。",
    slotEmpty: "選答案",
    propose: "提議合併",
    pairQ: "這兩個答案算不算同一個？",
    pairNote: "過半數說「算」就會合併",
    picked: "已選",
    mine: "你的答案",
    proposeBy: (n) => `${n} 提議合併`,
    agree: "算同一個",
    disagree: "不算",
    notEligible: "你這次不用投票",
    youVoted: (v) => (v ? "你投了：算同一個" : "你投了：不算"),
    passed: "✓ 已合併",
    failed: "✗ 不合併",
    skip: "沒有要合併",
    skipped: "你選了沒有要合併",
    skipCount: (a, b) => `${a} / ${b} 人表示沒有要合併，全部人按下就立即揭曉`,
    reveal: "揭曉",
    fastest: "最快 SYNC",
    noSync: "這一回合沒有人 Sync",
    others: "其他答案",
    sec: (t) => `${(t / 1000).toFixed(1)} 秒`,
    slower: "比較慢，沒有得分",
    later: "第三位或之後，沒有得分",
    merged: "投票合併",
    sync1: "默契 +1",
    noAnswer: (names) => `沒有作答：${names}`,
    nextRound: "準備進入下一回合",
    lastRound: "準備結算",
    bestPair: "最 Sync 拍檔：",
    noPair: "這局沒有人 Sync 過",
    radarTitle: (n) => `${n} 和誰最 Sync`,
    radarUnit: "同步回合數",
    pairRank: "最佳拍檔排名",
    pairCount: (c, r) => `${c} / ${r} 回合同步`,
    twoPlayer: (p) => `你們的默契度：${p}%`,
    endedEarly: "房主提前結算",
    again: "再玩一局",
    lobby: "返回大廳",
    waitHost: "等待房主決定是否再玩一局",
    ranking: "總分",
    attemptPill: (a, m) => `第 ${a} / ${m} 次`,
    historyTitle: "之前猜過",
    attemptN: (a) => `第 ${a} 次`,
    successTitle: "恭喜！成功 Sync",
    successSub: (a) => `第 ${a} 次就猜中`,
    voidTitle: "這一回合作廢",
    voidSub: (m) => `${m} 次都沒有人 Sync`,
    nextBtn: "下一回合",
    lastBtn: "看結算",
    nextWait: (a, b) => `${a} / ${b} 人準備好，全部人按下就立即開始`,
    nextDone: "你準備好了，等待其他人",
    capHint: "可以截圖留念",
    fastestTitle: "最快一次 Sync",
    fastestSub: (r, a) => `第 ${r} 回合 · 第 ${a} 次`,
    pairPick: "選一對看默契",
    axes: ["同步率", "一擊即中", "速度", "得分", "效率"],
    pairRadarTitle: (a, b) => `${a} × ${b} 默契雷達`,
    roundsUnit: "回合",
    logTitle: "查看紀錄",
    logHint: "點選每個回合查看大家猜過什麼",
    logRound: (r) => `第 ${r} 回合`,
    logSuccess: (a) => `第 ${a} 次 Sync`,
    logVoid: "作廢",
    allSync: "所有人都算 Sync",
    allSyncQ: "所有答案算同一個？",
    allSyncHint: "大家寫得很接近？一鍵提議全部合併",
    roundRecord: "本回合紀錄"
  }
};

function g6T() {
  return G6_TEXT[S.room?.language === "zh" ? "zh" : "yue"];
}

// 中文字算 15 個單位、英文字元算 7 個，上限 105（即中文 7 字、英文 15 字元；同伺服器一樣計法）。
function g6Units(text) {
  let units = 0;
  for (const ch of String(text || "").replace(/\s+/g, "")) {
    units += /[\u0000-ɏ]/.test(ch) ? 7 : 15;
  }
  return units;
}

function g6CountLabel(text) {
  const clean = String(text || "").replace(/\s+/g, "");
  const units = g6Units(clean);
  const hasCjk = [...clean].some((ch) => !/[\u0000-ɏ]/.test(ch));
  return hasCjk ? `${Math.ceil(units / 15)} / 7` : `${clean.length} / 15`;
}

function g6Head(game, extraPill = "") {
  const t = g6T();
  return `
    <div class="g6-head">
      <div>
        <div class="eyebrow">ROUND ${game.round} / ${game.totalRounds}</div>
        ${extraPill || `<span class="g6-pill-dark">${esc(t.attemptPill(game.attempt || 1, game.maxAttempts || 5))}</span>`}
      </div>
      ${game.endsAt ? `<div id="time" class="timer"></div>` : ""}
    </div>
  `;
}

// 之前幾次估咗咩：新嘅放上面。
function g6HistoryHtml(game, opts = {}) {
  const t = g6T();
  const history = game.history || [];
  if (!history.length) return "";
  const ordered = opts.chronological ? history : [...history].reverse();
  // 估緊嘅時候只顯示最近 8 次（相遇模式可以估好多次）；結算紀錄就全部顯示。
  const rows = opts.all || opts.chronological ? ordered : ordered.slice(0, 8);
  const hidden = ordered.length - rows.length;
  return `
    <div class="g6-history ${opts.cls || ""}">
      <div class="eyebrow">${esc(opts.title || t.historyTitle)}</div>
      ${hidden > 0 ? `<small class="g6-hist-more">${esc(lz(`仲有 ${hidden} 次較早嘅紀錄，結束後可以睇返`, `還有 ${hidden} 次較早的紀錄，結束後可以查看`))}</small>` : ""}
      ${rows.map((h) => `
        <div class="g6-hist-row">
          <span class="g6-hist-n">${esc(t.attemptN(h.attempt))}</span>
          <span class="g6-chips">
            ${h.entries.map((e) => `<span class="g6-chip ${e.id === S.playerId ? "mine" : ""}">${esc(e.nickname)} · ${esc(e.text)}</span>`).join("")}
          </span>
        </div>
      `).join("")}
    </div>
  `;
}

function renderGame6(game) {
  if (game.phase === "answering") return renderGame6Answering(game);
  if (game.phase === "merging") return renderGame6Merging(game);
  if (game.phase === "reveal") return renderGame6Reveal(game);
  if (game.phase === "gameover") return renderGame6Gameover(game);
}

function renderGame6Answering(game) {
  const t = g6T();
  const key = `g6-answer-${game.round}-${game.attempt}-${game.mySubmitted ? "done" : "open"}`;

  // 其他人交答案會觸發 state 廣播：只更新人數，唔好重畫，免得洗走你打緊嘅字。
  if (S.g6Key === key) {
    const count = $("#g6Count");
    if (count) count.textContent = `${game.submittedCount} / ${game.totalCount}`;
    return;
  }
  S.g6Key = key;
  S.g6Pick = [];

  $("#gamePanel").innerHTML = `
    ${g6Head(game)}
    <h2 class="g6-big">${esc(t.answerTitle)}</h2>
    <p class="g6-sub">${esc(t.answerSub)}</p>

    ${
      game.mySubmitted
        ? `
          <div class="g6-locked">
            <span class="g6-locked-label">${esc(t.locked)}</span>
            <strong>${esc(game.myAnswer || "")}</strong>
          </div>
          <p class="g6-sub">${esc(t.waitOthers)}</p>
        `
        : `
          <label class="g6-field">
            <span>${esc(t.yourAnswer)}</span>
            <span class="g6-input-row">
              <input id="g6Input" type="text" maxlength="15" autocomplete="off" placeholder="${esc(t.placeholder)}">
              <button id="g6Submit" type="button" class="btn btn-dark g6-lock-btn" disabled>${esc(t.lock)}</button>
            </span>
            <span class="g6-hint">
              <span id="g6Limit">${esc(t.limit)} · ${esc(t.lockNote)}</span>
              <span id="g6Units">0 / 7</span>
            </span>
          </label>
        `
    }

    <div class="g6-status">
      <span>${esc(t.answered)}</span>
      <strong id="g6Count">${game.submittedCount} / ${game.totalCount}</strong>
    </div>
    ${g6HistoryHtml(game)}
  `;

  const input = $("#g6Input");
  const button = $("#g6Submit");
  if (input && button) {
    const update = () => {
      const clean = input.value.replace(/\s+/g, "");
      const units = g6Units(clean);
      const tooLong = units > 105;
      $("#g6Units").textContent = g6CountLabel(input.value);
      $("#g6Limit").textContent = tooLong ? t.tooLong : `${t.limit} · ${t.lockNote}`;
      $("#g6Limit").classList.toggle("g6-warn", tooLong);
      button.disabled = !clean || tooLong;
    };
    const submit = () => {
      const value = input.value.trim();
      if (!value) return flash(t.empty);
      if (g6Units(value) > 105) return flash(t.tooLong);
      button.disabled = true;
      send({ type: "g6:submit", text: value });
    };
    input.addEventListener("input", update);
    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && !event.isComposing) submit();
    });
    button.addEventListener("click", submit);
    input.focus();
  }

  if (game.endsAt) startTimer($("#time"), game.endsAt);
}

function g6Words(words) {
  return (words || []).map(esc).join(" / ");
}

function renderGame6Merging(game) {
  const t = g6T();
  S.g6Key = `g6-merge-${game.round}`;
  if (S.g6PickRound !== `${game.round}-${game.attempt}`) {
    S.g6Pick = [];
    S.g6PickRound = `${game.round}-${game.attempt}`;
  }
  const groupIds = new Set((game.groups || []).map((g) => g.id));
  S.g6Pick = (S.g6Pick || []).filter((id) => groupIds.has(id));

  if (game.autoPair) return renderGame6Pair(game);

  const groupsHtml = (game.groups || []).map((g) => {
    const picked = S.g6Pick.includes(g.id);
    return `
      <button type="button" class="g6-group ${picked ? "picked" : ""}" onclick="g6PickGroup('${g.id}')">
        <strong>${g6Words(g.words)}</strong>
        <span>${g.count} 人${picked ? ` · ${esc(t.picked)}` : ""}${g.id === game.myGroupId ? ` · ${esc(t.mine)}` : ""}</span>
      </button>
    `;
  }).join("");

  const proposalsHtml = (game.proposals || []).map((pr) => {
    let action = "";
    if (pr.status === "passed") action = `<p class="g6-pr-result">${esc(t.passed)}</p>`;
    else if (pr.status === "failed") action = `<p class="g6-pr-result">${esc(t.failed)}</p>`;
    else if (!pr.myEligible) action = `<p class="g6-pr-note">${esc(t.notEligible)}</p>`;
    else if (pr.myVote !== null && pr.myVote !== undefined) action = `<p class="g6-pr-note">${esc(t.youVoted(pr.myVote))}</p>`;
    else action = `
      <div class="g6-pr-actions">
        <button type="button" class="btn btn-yellow" onclick="g6VoteMerge('${pr.id}', true)">${esc(t.agree)}</button>
        <button type="button" class="btn g6-ghost" onclick="g6VoteMerge('${pr.id}', false)">${esc(t.disagree)}</button>
      </div>
    `;
    return `
      <div class="g6-proposal ${pr.status}">
        <div class="eyebrow">${esc(t.proposeBy(pr.byNickname))}</div>
        <div class="g6-pr-words">
          ${
            pr.kind === "all"
              ? `${pr.wordsA.map((w) => `<span>${esc(w)}</span>`).join("<b>=</b>")}<b>？</b>`
              : `<span>${g6Words(pr.wordsA)}</span><b>=</b><span>${g6Words(pr.wordsB)}</span><b>？</b>`
          }
        </div>
        ${action}
        <div class="g6-pr-count">已投 ${pr.yes + pr.no} / ${pr.eligibleCount}</div>
      </div>
    `;
  }).join("");

  $("#gamePanel").innerHTML = `
    ${g6Head(game)}
    <h2 class="g6-mid">${esc(t.mergeTitle)}</h2>
    <div class="g6-groups">${groupsHtml}</div>
    <p class="g6-sub">${esc(t.mergeHint)}</p>
    <div class="g6-pickbar">
      ${[0, 1].map((i) => {
        const g = (game.groups || []).find((x) => x.id === S.g6Pick[i]);
        return g
          ? `<button type="button" class="g6-slot filled" onclick="g6PickGroup('${g.id}')">${g6Words(g.words)}</button>`
          : `<span class="g6-slot">${esc(t.slotEmpty)}</span>`;
      }).join('<b class="g6-eq">=</b>')}
      <button type="button" class="btn btn-dark g6-propose" onclick="g6ProposePick()" ${S.g6Pick.length === 2 ? "" : "disabled"}>${esc(t.propose)}</button>
    </div>
    ${
      (game.groups || []).length >= 3 && !(game.proposals || []).some((p) => p.kind === "all" && p.status === "open")
        ? `<div class="g6-allsync">
            <small>${esc(t.allSyncHint)}</small>
            <button type="button" class="btn btn-yellow" onclick="g6ProposeAll()">${esc(t.allSync)}</button>
          </div>`
        : ""
    }
    ${proposalsHtml}
    <div class="g6-status">
      ${
        game.mySkip
          ? `<span>${esc(t.skipped)}</span>`
          : `<button type="button" class="btn g6-ghost" onclick="g6Skip()">${esc(t.skip)}</button>`
      }
      <small>${esc(t.skipCount(game.skipCount, game.totalCount))}</small>
    </div>
    ${g6HistoryHtml(game)}
  `;

  if (game.endsAt) startTimer($("#time"), game.endsAt);
}

window.g6PickGroup = (id) => {
  const game = S.room?.gameState;
  if (!game || game.phase !== "merging") return;
  if (S.g6Pick.includes(id)) {
    S.g6Pick = S.g6Pick.filter((x) => x !== id);
  } else {
    // 最多揀兩個；揀第三個就換走最早揀嗰個。
    S.g6Pick = [...S.g6Pick, id].slice(-2);
  }
  renderGame6Merging(game);
};

window.g6ProposeAll = () => {
  send({ type: "g6:propose-all" });
};

window.g6ProposePick = () => {
  const game = S.room?.gameState;
  if (!game || game.phase !== "merging" || S.g6Pick.length !== 2) return;
  const [a, b] = S.g6Pick;
  S.g6Pick = [];
  send({ type: "g6:propose", a, b });
};

// 得兩個答案（例如二人局）：直接問「呢兩個算唔算同一個？」
function renderGame6Pair(game) {
  const t = g6T();
  const pr = (game.proposals || [])[0];
  if (!pr) return;
  let action = "";
  if (pr.status === "passed") action = `<p class="g6-pr-result">${esc(t.passed)}</p>`;
  else if (pr.status === "failed") action = `<p class="g6-pr-result">${esc(t.failed)}</p>`;
  else if (!pr.myEligible) action = "";
  else if (pr.myVote !== null && pr.myVote !== undefined) action = `<p class="g6-pr-note">${esc(t.youVoted(pr.myVote))}</p>`;
  else action = `
    <div class="g6-pr-actions">
      <button type="button" class="btn btn-yellow" onclick="g6VoteMerge('${pr.id}', true)">${esc(t.agree)}</button>
      <button type="button" class="btn g6-ghost" onclick="g6VoteMerge('${pr.id}', false)">${esc(t.disagree)}</button>
    </div>
  `;
  $("#gamePanel").innerHTML = `
    ${g6Head(game)}
    <h2 class="g6-mid">${esc(t.pairQ)}</h2>
    <div class="g6-proposal g6-pair">
      <div class="g6-pr-words g6-pair-words">
        <span>${g6Words(pr.wordsA)}</span><b>=</b><span>${g6Words(pr.wordsB)}</span><b>？</b>
      </div>
      ${action}
      <div class="g6-pr-count">已投 ${pr.yes + pr.no} / ${pr.eligibleCount} · ${esc(t.pairNote)}</div>
    </div>
    ${g6HistoryHtml(game)}
  `;
  if (game.endsAt) startTimer($("#time"), game.endsAt);
}

window.g6VoteMerge = (proposalId, agree) => {
  send({ type: "g6:vote", proposalId, agree });
};

window.g6Skip = () => {
  send({ type: "g6:skip" });
};

window.g6EndEarly = async () => {
  const ok = await askConfirm("肯定提前結算？之後就唔可以再繼續呢局。");
  if (!ok) return;
  send({ type: "g6:end" });
};

window.g6Restart = () => {
  send({ type: "g6:restart" });
};

function g6NextHtml(game) {
  const t = g6T();
  const last = game.round >= game.totalRounds;
  return `
    <div class="g6-status">
      ${
        game.myNext
          ? `<span>${esc(t.nextDone)}</span>`
          : `<button type="button" class="btn btn-dark" onclick="g6Next()">${esc(last ? t.lastBtn : t.nextBtn)}</button>`
      }
      <small>${esc(t.nextWait(game.nextCount || 0, game.totalCount || 0))}</small>
    </div>
  `;
}

window.g6Next = () => {
  send({ type: "g6:next" });
};

function renderGame6Reveal(game) {
  const t = g6T();
  const result = game.result || { groups: [] };

  if (!result.success) {
    $("#gamePanel").innerHTML = `
      ${g6Head(game, `<span class="g6-pill-dark">${esc(t.voidTitle)}</span>`)}
      <div class="g6-win g6-void">
        <div class="g6-win-word g6-none">${esc(t.voidTitle)}</div>
        <p class="g6-sub" style="text-align:center">${esc(t.voidSub(game.maxAttempts || 5))}</p>
        ${g6HistoryHtml(game, { chronological: true, title: t.roundRecord, cls: "g6-record" })}
      </div>
      ${g6NextHtml(game)}
    `;
    if (game.endsAt) startTimer($("#time"), game.endsAt);
    return;
  }

  const winner = result.groups.find((g) => g.id === result.winnerGroupId) || null;
  const winnerIds = new Set(result.winnerIds || []);
  const memberChip = (m) => `
    <span class="g6-chip ${m.merged ? "merged" : ""}">
      ${esc(m.nickname)} · ${esc(m.text)} · ${esc(t.sec(m.t))}${m.merged ? ` · ${esc(t.merged)}` : ""}
    </span>
  `;

  const othersHtml = result.groups
    .filter((g) => !winner || g.id !== winner.id)
    .map((g) => `
      <div class="g6-other">
        <div class="g6-other-head">
          <strong>${g6Words(g.words)}</strong>
          ${g.syncAt !== null ? `<small>${esc(t.sec(g.syncAt))} Sync · ${esc(t.slower)}</small>` : ""}
        </div>
        <div class="g6-chips">${g.members.map(memberChip).join("")}</div>
        ${g.syncAt !== null ? `<small class="g6-other-note">${esc(t.sync1)}</small>` : ""}
      </div>
    `).join("");

  $("#gamePanel").innerHTML = `
    ${g6Head(game, `<span class="g6-pill-dark">${esc(t.successSub(result.attempt))}</span>`)}
    <div class="g6-win g6-success">
      <div class="g6-congrats">${esc(t.successTitle)}</div>
      <div class="g6-win-word">${g6Words(winner.words)}</div>
      <div class="g6-win-pair">
        ${winner.members.filter((m) => winnerIds.has(m.id)).map((m) => `
          <div class="g6-win-player">
            <b>${esc(m.nickname)}</b>
            <small>${esc(m.text)} · ${esc(t.sec(m.t))}</small>
            <strong>+${result.points}</strong>
          </div>
        `).join("")}
      </div>
      ${winner.members.filter((m) => !winnerIds.has(m.id)).map((m) => `
        <div class="g6-win-extra">
          <span>${esc(m.nickname)}「${esc(m.text)}」· ${esc(t.sec(m.t))}${m.merged ? ` · ${esc(t.merged)}` : ""} · ${esc(t.later)}</span>
          <span>${esc(t.sync1)}</span>
        </div>
      `).join("")}
      <small class="g6-cap">${esc(t.capHint)} · ${esc(t.sec(winner.syncAt))} Sync</small>
      ${g6HistoryHtml(game, { chronological: true, title: t.roundRecord, cls: "g6-record" })}
    </div>
    ${g6NextHtml(game)}
    ${othersHtml ? `<div class="eyebrow g6-section-label">${esc(t.others)}</div>${othersHtml}` : ""}
    ${result.noAnswer?.length ? `<p class="g6-sub">${esc(t.noAnswer(result.noAnswer.join("、")))}</p>` : ""}
  `;

  if (game.endsAt) startTimer($("#time"), game.endsAt);
}

function g6PairMap(pairs) {
  const map = {};
  for (const p of pairs || []) {
    map[`${p.a}|${p.b}`] = p.count;
    map[`${p.b}|${p.a}`] = p.count;
  }
  return map;
}

// 通用雷達圖：axes = [{label, sub, value(0–1)}]
function g6RadarSvg(axes, ariaLabel) {
  const k = axes.length;
  const cx = 165, cy = 135, R = 92;
  const pt = (i, f) => {
    const a = (-90 + (360 / k) * i) * Math.PI / 180;
    return [cx + R * f * Math.cos(a), cy + R * f * Math.sin(a)];
  };
  const ring = (f) => axes.map((_, i) => pt(i, f).map((v) => v.toFixed(1)).join(",")).join(" ");
  const spokes = axes.map((_, i) => {
    const [x, y] = pt(i, 1);
    return `<line x1="${cx}" y1="${cy}" x2="${x.toFixed(1)}" y2="${y.toFixed(1)}"></line>`;
  }).join("");
  const poly = axes.map((ax, i) => pt(i, Math.max(0, Math.min(1, ax.value))).map((v) => v.toFixed(1)).join(",")).join(" ");
  const labels = axes.map((ax, i) => {
    const a = (-90 + (360 / k) * i) * Math.PI / 180;
    const x = cx + (R + 24) * Math.cos(a);
    const y = cy + (R + 20) * Math.sin(a);
    const anchor = Math.abs(Math.cos(a)) < 0.2 ? "middle" : Math.cos(a) > 0 ? "start" : "end";
    return `
      <text x="${x.toFixed(1)}" y="${(y - 2).toFixed(1)}" text-anchor="${anchor}" class="g6-rl-name">${esc(ax.label)}</text>
      <text x="${x.toFixed(1)}" y="${(y + 13).toFixed(1)}" text-anchor="${anchor}" class="g6-rl-val">${esc(ax.sub)}</text>
    `;
  }).join("");
  return `
    <svg class="g6-radar" viewBox="0 0 330 270" role="img" aria-label="${esc(ariaLabel)}">
      <g class="g6-grid">
        <polygon points="${ring(1)}" class="outer"></polygon>
        <polygon points="${ring(0.75)}"></polygon>
        <polygon points="${ring(0.5)}"></polygon>
        <polygon points="${ring(0.25)}"></polygon>
        ${spokes}
      </g>
      <polygon points="${poly}" class="g6-poly"></polygon>
      ${labels}
    </svg>
  `;
}

// 二／三人局：用 5 項默契指標畫一對玩家嘅雷達圖。
function g6PairAxes(pair, rounds, maxAttempts) {
  const t = g6T();
  const r = Math.max(1, rounds);
  const pct = (v) => `${Math.round(v * 100)}%`;
  const eff = pair.count ? (maxAttempts + 1 - pair.attemptsAvg) / maxAttempts : 0;
  const vals = [
    pair.count / r,
    pair.first / r,
    pair.speedAvg,
    pair.scored / r,
    eff
  ];
  const subs = [
    `${pair.count} / ${rounds}`,
    `${pair.first} / ${rounds}`,
    pct(pair.speedAvg),
    `${pair.scored} / ${rounds}`,
    pair.count ? `${pair.attemptsAvg.toFixed(1)} 次` : "—"
  ];
  return t.axes.map((label, i) => ({ label, sub: subs[i], value: vals[i] }));
}

function renderGame6Gameover(game) {
  if (game.mode === "meet") return renderGame6Meet(game);
  const t = g6T();
  S.g6Key = "g6-over";
  const players = S.room.players || [];
  const ranking = game.ranking || [];
  const pairs = game.pairs || [];
  const rounds = Math.max(1, game.playedRounds || 0);
  const counts = g6PairMap(pairs);
  const top = pairs[0] && pairs[0].count > 0 ? pairs[0] : null;
  const isHost = S.room.hostId === S.playerId;
  const maxAttempts = game.maxAttempts || 5;

  let chartHtml = "";
  if (players.length >= 4) {
    if (!S.g6RadarSel || !players.some((p) => p.id === S.g6RadarSel)) {
      S.g6RadarSel = players.some((p) => p.id === S.playerId) ? S.playerId : players[0]?.id;
    }
    const sel = players.find((p) => p.id === S.g6RadarSel) || players[0];
    const axes = players.filter((p) => p.id !== sel.id).map((p) => {
      const c = counts[`${sel.id}|${p.id}`] || 0;
      return { label: p.nickname, sub: `${c} / ${rounds}`, value: c / rounds };
    });
    chartHtml = `
      <div class="g6-chart">
        <div class="g6-chart-head">
          <strong>${esc(t.radarTitle(sel.nickname))}</strong>
          <small>${esc(t.radarUnit)} / ${rounds}</small>
        </div>
        <div class="g6-radar-chips">
          ${players.map((p) => `
            <button type="button" class="g6-rchip ${p.id === sel.id ? "active" : ""}" onclick="g6RadarPick('${p.id}')">${esc(p.nickname)}</button>
          `).join("")}
        </div>
        ${g6RadarSvg(axes, `${sel.nickname} 同其他玩家嘅同步雷達圖`)}
      </div>
    `;
  } else if (pairs.length) {
    const keyOf = (p) => `${p.a}|${p.b}`;
    if (!S.g6PairSel || !pairs.some((p) => keyOf(p) === S.g6PairSel)) S.g6PairSel = keyOf(pairs[0]);
    const pair = pairs.find((p) => keyOf(p) === S.g6PairSel) || pairs[0];
    chartHtml = `
      <div class="g6-chart">
        <div class="g6-chart-head">
          <strong>${esc(t.pairRadarTitle(pair.aNickname, pair.bNickname))}</strong>
          ${players.length === 2 ? `<small>${esc(t.twoPlayer(Math.round((pair.count / rounds) * 100)))}</small>` : `<small>${esc(t.pairPick)}</small>`}
        </div>
        ${
          pairs.length > 1
            ? `<div class="g6-radar-chips">
                ${pairs.map((p) => `
                  <button type="button" class="g6-rchip ${keyOf(p) === keyOf(pair) ? "active" : ""}" onclick="g6PairPick('${keyOf(p)}')">${esc(p.aNickname)} × ${esc(p.bNickname)}</button>
                `).join("")}
              </div>`
            : ""
        }
        ${g6RadarSvg(g6PairAxes(pair, game.playedRounds || 0, maxAttempts), `${pair.aNickname} 同 ${pair.bNickname} 嘅默契雷達圖`)}
      </div>
    `;
  }

  const fastest = game.fastest;
  const fastestHtml = fastest
    ? `
      <div class="g6-fastest">
        <div class="eyebrow">${esc(t.fastestTitle)}</div>
        <div class="g6-fastest-main">
          <strong>${g6Words(fastest.words)}</strong>
          <span class="g6-pill-dark">${esc(t.sec(fastest.t))}</span>
        </div>
        <small>${esc(fastest.aNickname)} × ${esc(fastest.bNickname)} · ${esc(t.fastestSub(fastest.round, fastest.attempt))}</small>
      </div>
    `
    : "";

  const log = game.log || [];
  const logHtml = log.length
    ? `
      <details class="g6-log">
        <summary class="g6-chart-head g6-log-head">
          <strong>${esc(t.logTitle)}</strong>
          <small>${esc(t.logHint)}</small>
        </summary>
        ${log.map((r) => `
          <details class="g6-log-round">
            <summary>
              <span class="g6-log-r">${esc(t.logRound(r.round))}</span>
              ${
                r.success
                  ? `<span class="g6-log-word">${g6Words(r.words)}</span>
                     <span class="g6-log-meta">${esc(r.winners.join(" × "))} · ${esc(t.logSuccess(r.attempt))} · ${esc(t.sec(r.syncAt))} · +${r.points}</span>`
                  : `<span class="g6-log-meta">${esc(t.logVoid)}</span>`
              }
            </summary>
            ${(r.history || []).map((h) => `
              <div class="g6-hist-row">
                <span class="g6-hist-n">${esc(t.attemptN(h.attempt))}</span>
                <span class="g6-chips">
                  ${h.entries.map((e) => `<span class="g6-chip ${e.id === S.playerId ? "mine" : ""}">${esc(e.nickname)} · ${esc(e.text)}</span>`).join("")}
                </span>
              </div>
            `).join("")}
          </details>
        `).join("")}
      </details>
    `
    : "";

  $("#gamePanel").innerHTML = `
    <div class="eyebrow">GAME OVER · ${game.playedRounds || 0} ROUNDS${game.endedEarly ? ` · ${esc(t.endedEarly)}` : ""}</div>
    <h2 class="g6-mid">
      ${top ? `${esc(t.bestPair)}<span>${esc(top.aNickname)} × ${esc(top.bNickname)}</span>` : esc(t.noPair)}
    </h2>

    <div class="g6-rank">
      ${ranking.map((r, i) => `
        <div class="g6-rank-row ${i === 0 ? "first" : ""} ${r.id === S.playerId ? "me" : ""}">
          <span>${i + 1} · ${esc(r.nickname)}</span><b>${r.score}</b>
        </div>
      `).join("")}
    </div>

    ${fastestHtml}

    ${chartHtml}

    ${
      pairs.length > 1
        ? `
          <div class="eyebrow g6-section-label">${esc(t.pairRank)}</div>
          <div class="g6-pairs">
            ${pairs.slice(0, 3).map((p, i) => `
              <div class="g6-pair-row ${i === 0 && p.count > 0 ? "first" : ""}">
                <span>${esc(p.aNickname)} × ${esc(p.bNickname)}</span>
                <b>${esc(t.pairCount(p.count, rounds))}</b>
              </div>
            `).join("")}
          </div>
        `
        : ""
    }

    ${logHtml}

    <div class="g6-end-actions">
      ${isHost ? `<button type="button" class="btn btn-yellow" onclick="g6Restart()">${esc(t.again)}</button>` : `<p class="g6-sub">${esc(t.waitHost)}</p>`}
      <button type="button" class="btn btn-outline" onclick="leaveRoom()">${esc(t.lobby)}</button>
    </div>
  `;
  clearInterval(S.timer);
}

window.g6RadarPick = (id) => {
  S.g6RadarSel = id;
  if (S.room?.gameState?.phase === "gameover") renderGame6Gameover(S.room.gameState);
};

window.g6PairPick = (key) => {
  S.g6PairSel = key;
  if (S.room?.gameState?.phase === "gameover") renderGame6Gameover(S.room.gameState);
};

window.restart2 = () => {
  send({ type: "g2:restart" });
};

/* =========================
   Game 7 · 數字炸彈
========================= */

const G7_TEXT = {
  yue: {
    roundLabel: (r, t) => `ROUND ${r} / ${t}`,
    bombInfo: (n, alive) => `第 ${n} 個炸彈 · 剩 ${alive} 人`,
    yourTurn: "輪到你！",
    turnOf: (n) => `輪到 ${n}`,
    thinking: (n) => `${n} 諗緊…`,
    rangeLabel: "炸彈喺呢個範圍入面",
    onlyBomb: "淨係剩返炸彈一個數字！",
    guess: "估！",
    inputLabel: "你估嘅數字",
    low: "太細",
    high: "太大",
    boom: "爆咗",
    auto: "（超時）",
    guessed: (n, v) => `${n} 估 ${v}`,
    used: (n, c) => `${n} 用咗「${c}」`,
    assigned: (n, t) => `${n} 用「指定」掟俾 ${t}`,
    offlineOut: (n) => `${n} 斷線出局`,
    skillTag: "技能",
    outTag: "出局",
    turnTag: "估緊",
    you: "你",
    cards: { skip: "跳過", reverse: "反轉", assign: "指定" },
    cardDesc: {
      skip: "唔使估，交俾下一位",
      reverse: "方向倒轉，交返俾上一位",
      assign: "揀一個人代你估"
    },
    yourCard: "你嘅技能卡",
    use: "使用",
    cardUsed: "今個炸彈張卡已經用咗",
    noSkills: "2 人局不設技能卡",
    cardWait: "輪到你先用得",
    viaAssign: (by) => `${by} 指定咗你！`,
    viaSkip: (by) => `${by} 跳過咗，輪到你`,
    viaReverse: (by) => `${by} 反轉咗方向，輪到你`,
    assignEyebrow: "使用技能卡 · 指定",
    assignTitle: "掟俾邊個？",
    nowRange: "而家範圍",
    assignHint: "被指定嘅人如果有卡，可以即刻再掟出去",
    cancel: "取消",
    assignTo: (n) => `指定${n}`,
    pickFirst: "揀一個人先",
    spectateEyebrow: "你已出局 · 觀戰中",
    onlyOut: "只有出局嘅人睇到",
    bombIs: "今次個炸彈係",
    markerNote: "紅線係炸彈位置",
    revive: "下個回合開始時你會復活",
    boomTitle: (n) => `${n} 爆咗！`,
    bombWas: "炸彈係",
    viaAssignBoom: (by, n) => `${by} 用「指定」掟咗俾 ${n}`,
    autoBoom: "超時，系統幫佢估中咗",
    left: (n) => `仲剩 ${n} 人`,
    newBomb: "新炸彈 1–100",
    startBy: (n) => `由 ${n} 開始`,
    roundWin: (n) => `${n} 贏咗呢個回合！`,
    nextRound: (r) => `第 ${r} 回合準備開始`,
    lastRound: "最後一個回合完結",
    roundsDone: (n) => `${n} 個回合完結`,
    endedEarly: "提前結算",
    tieTitle: "並列贏家！",
    winTitle: "贏家！",
    noWinner: "未有人贏到回合",
    survived: (n) => `生存到最後 ${n} 次`,
    perRound: "每回合贏家",
    ranking: "排名",
    again: "再玩一場",
    waitHost: "等房主決定再玩一場",
    lobby: "返大廳",
    confirmEnd: "肯定提前結算？之後就唔可以再繼續呢局。"
  },
  zh: {
    roundLabel: (r, t) => `ROUND ${r} / ${t}`,
    bombInfo: (n, alive) => `第 ${n} 顆炸彈 · 剩 ${alive} 人`,
    yourTurn: "輪到你了！",
    turnOf: (n) => `輪到 ${n}`,
    thinking: (n) => `${n} 思考中…`,
    rangeLabel: "炸彈就在這個範圍裡",
    onlyBomb: "只剩下炸彈一個數字了！",
    guess: "猜！",
    inputLabel: "你猜的數字",
    low: "太小",
    high: "太大",
    boom: "爆炸",
    auto: "（逾時）",
    guessed: (n, v) => `${n} 猜 ${v}`,
    used: (n, c) => `${n} 使用了「${c}」`,
    assigned: (n, t) => `${n} 用「指定」丟給 ${t}`,
    offlineOut: (n) => `${n} 斷線出局`,
    skillTag: "技能",
    outTag: "出局",
    turnTag: "猜數中",
    you: "你",
    cards: { skip: "跳過", reverse: "反轉", assign: "指定" },
    cardDesc: {
      skip: "不用猜，直接交給下一位",
      reverse: "方向反轉，交回給上一位",
      assign: "選一個人替你猜"
    },
    yourCard: "你的技能卡",
    use: "使用",
    cardUsed: "這顆炸彈的卡已經用掉",
    noSkills: "2 人局不設技能卡",
    cardWait: "輪到你才能使用",
    viaAssign: (by) => `${by} 指定了你！`,
    viaSkip: (by) => `${by} 跳過了，輪到你`,
    viaReverse: (by) => `${by} 反轉了方向，輪到你`,
    assignEyebrow: "使用技能卡 · 指定",
    assignTitle: "丟給誰？",
    nowRange: "目前範圍",
    assignHint: "被指定的人如果有卡，可以馬上再丟出去",
    cancel: "取消",
    assignTo: (n) => `指定${n}`,
    pickFirst: "請先選一個人",
    spectateEyebrow: "你已出局 · 觀戰中",
    onlyOut: "只有出局的人看得到",
    bombIs: "這次的炸彈是",
    markerNote: "紅線是炸彈的位置",
    revive: "下個回合開始時你會復活",
    boomTitle: (n) => `${n} 爆炸了！`,
    bombWas: "炸彈是",
    viaAssignBoom: (by, n) => `${by} 用「指定」丟給了 ${n}`,
    autoBoom: "逾時，系統替他猜中了",
    left: (n) => `還剩 ${n} 人`,
    newBomb: "新炸彈 1–100",
    startBy: (n) => `由 ${n} 開始`,
    roundWin: (n) => `${n} 贏得這個回合！`,
    nextRound: (r) => `第 ${r} 回合準備開始`,
    lastRound: "最後一個回合結束",
    roundsDone: (n) => `${n} 個回合結束`,
    endedEarly: "提前結算",
    tieTitle: "並列贏家！",
    winTitle: "贏家！",
    noWinner: "還沒有人贏得回合",
    survived: (n) => `撐到最後 ${n} 次`,
    perRound: "每回合贏家",
    ranking: "排名",
    again: "再玩一場",
    waitHost: "等房主決定要不要再玩一場",
    lobby: "回大廳",
    confirmEnd: "確定提前結算？之後就不能再繼續這一局。"
  }
};

function g7T() {
  return G7_TEXT[S.room?.language === "zh" ? "zh" : "yue"];
}

function g7Nick(id) {
  if (id && id === S.playerId) return g7T().you;
  return S.room?.players?.find((p) => p.id === id)?.nickname || "玩家";
}

const G7_CARD_ICONS = {
  skip: '<path d="M5 6l6 6-6 6M13 6l6 6-6 6"></path>',
  reverse: '<path d="M4 9h13l-3-3M20 15H7l3 3"></path>',
  assign: '<circle cx="12" cy="12" r="8"></circle><circle cx="12" cy="12" r="3"></circle><path d="M12 2v3M12 19v3M2 12h3M19 12h3"></path>'
};

function g7CardIcon(card, size = 24) {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${G7_CARD_ICONS[card] || ""}</svg>`;
}

function g7Head(game, eyebrow) {
  return `
    <div class="g7-head">
      <div>
        <div class="eyebrow">${esc(g7T().roundLabel(game.round, game.totalRounds))}</div>
        <span class="g7-pill">${esc(eyebrow)}</span>
      </div>
      ${game.phase === "turn" && game.endsAt ? `<div id="time" class="timer"></div>` : ""}
    </div>
  `;
}

function g7RangeHtml(game, opts = {}) {
  const t = g7T();
  const low = game.low;
  const high = game.high;
  const left = ((low - 1) / 100) * 100;
  const width = ((high - low + 1) / 100) * 100;
  const marker = opts.bomb !== null && opts.bomb !== undefined
    ? `<div class="g7-marker" style="left:${((opts.bomb - 0.5) / 100) * 100}%"></div>`
    : "";
  return `
    <div class="g7-range ${low === high ? "g7-range-last" : ""}">
      ${opts.hideLabel ? "" : `<div class="g7-range-label">${esc(low === high ? t.onlyBomb : t.rangeLabel)}</div>`}
      <div class="g7-range-nums">
        ${low === high
          ? `<span>${low}</span>`
          : `<span>${low}</span><b>—</b><span>${high}</span>`}
      </div>
      <div class="g7-bar" role="img" aria-label="${low}–${high}">
        <div class="g7-bar-fill" style="left:${left}%;width:${width}%"></div>
        ${marker}
      </div>
      <div class="g7-bar-ends"><span>1</span><span>100</span></div>
      ${opts.note ? `<p class="g7-range-note">${esc(opts.note)}</p>` : ""}
    </div>
  `;
}

function g7HistoryHtml(game, limit = 3) {
  const t = g7T();
  const rows = [...(game.history || [])].reverse().slice(0, limit);
  if (!rows.length) return "";
  return `
    <div class="g7-hist">
      ${rows.map((h) => {
        if (h.kind === "card") {
          const label = h.card === "assign"
            ? t.assigned(g7Nick(h.id), g7Nick(h.targetId))
            : t.used(g7Nick(h.id), t.cards[h.card] || h.card);
          return `<div class="g7-hist-row"><span>${esc(label)}</span><span class="g7-tag">${esc(t.skillTag)}</span></div>`;
        }
        if (h.kind === "out") {
          return `<div class="g7-hist-row"><span>${esc(t.offlineOut(g7Nick(h.id)))}</span><span class="g7-tag">${esc(t.outTag)}</span></div>`;
        }
        const res = h.result === "low" ? t.low : h.result === "high" ? t.high : t.boom;
        return `<div class="g7-hist-row ${h.id === S.playerId ? "mine" : ""}"><span>${esc(t.guessed(g7Nick(h.id), h.value))}${h.auto ? esc(t.auto) : ""}</span><span class="g7-tag">${esc(res)}</span></div>`;
      }).join("")}
    </div>
  `;
}

function g7CardHtml(game, isMyTurn) {
  const t = g7T();
  const card = game.myCard;
  if (!card) {
    return `<div class="g7-card g7-card-empty"><span>${esc(game.skillsOn === false ? t.noSkills : t.cardUsed)}</span></div>`;
  }
  return `
    <div class="g7-card">
      <div class="g7-card-face">${g7CardIcon(card)}</div>
      <div class="g7-card-text">
        <div class="g7-card-eyebrow">${esc(t.yourCard)}</div>
        <strong>${esc(t.cards[card])}</strong>
        <p>${esc(t.cardDesc[card])}</p>
      </div>
      ${isMyTurn
        ? `<button type="button" class="g7-card-btn" onclick="g7UseCard()">${esc(t.use)}</button>`
        : `<span class="g7-card-wait">${esc(t.cardWait)}</span>`}
    </div>
  `;
}

function renderGame7(game) {
  const me = S.playerId;
  const alive = game.alive || [];
  const isAlive = alive.includes(me);
  const isMyTurn = game.phase === "turn" && game.currentId === me;

  if (!isMyTurn || game.myCard !== "assign") S.g7Picking = false;

  const key = JSON.stringify([
    game.phase, game.round, game.bombIndex, game.turnSeq, alive.length,
    game.myCard, !!S.g7Picking, S.g7Picking ? S.g7Pick : null, S.room?.language,
    game.phase === "gameover" ? (game.ranking || []).map((p) => p.id + p.score).join() : ""
  ]);
  if (S.g7Key === key && $("#gamePanel .g7-root")) return;
  S.g7Key = key;

  if (game.phase === "gameover") return renderGame7Gameover(game);
  if (game.phase === "boom") return renderGame7Boom(game);
  if (!isAlive) return renderGame7Spectate(game);
  if (isMyTurn && S.g7Picking) return renderGame7Assign(game);
  return renderGame7Turn(game, isMyTurn);
}

function renderGame7Turn(game, isMyTurn) {
  const t = g7T();
  const viaLine = isMyTurn && game.via
    ? (game.via.card === "assign" ? t.viaAssign(g7Nick(game.via.by))
      : game.via.card === "reverse" ? t.viaReverse(g7Nick(game.via.by))
      : t.viaSkip(g7Nick(game.via.by)))
    : "";

  $("#gamePanel").innerHTML = `
    <div class="g7-root ${isMyTurn ? "g7-my-turn" : ""}">
      ${g7Head(game, t.bombInfo(game.bombIndex, (game.alive || []).length))}
      <h2 class="g7-big">${esc(isMyTurn ? t.yourTurn : t.thinking(g7Nick(game.currentId)))}</h2>
      ${viaLine ? `<p class="g7-via">${esc(viaLine)}</p>` : ""}
      ${g7RangeHtml(game)}
      ${g7HistoryHtml(game)}
      ${isMyTurn ? `
        <form class="g7-guess" onsubmit="event.preventDefault();g7Guess()">
          <label class="g7-guess-field">
            <span class="sr-only">${esc(t.inputLabel)}</span>
            <input id="g7Input" type="number" inputmode="numeric" min="${game.low}" max="${game.high}" step="1"
              placeholder="${game.low}–${game.high}" ${game.low === game.high ? `value="${game.low}"` : ""} autocomplete="off">
          </label>
          <button type="submit" class="btn btn-dark g7-guess-btn">${esc(t.guess)}</button>
        </form>
      ` : ""}
      ${g7CardHtml(game, isMyTurn)}
    </div>
  `;

  startTimer($("#time"), game.endsAt);
  if (isMyTurn) {
    const input = $("#g7Input");
    if (input && window.matchMedia("(pointer:fine)").matches) input.focus();
  }
}

function renderGame7Assign(game) {
  const t = g7T();
  const choices = (game.alive || []).filter((id) => id !== S.playerId);
  const outIds = (game.order || []).filter((id) => !(game.alive || []).includes(id));
  const pick = choices.includes(S.g7Pick) ? S.g7Pick : null;

  $("#gamePanel").innerHTML = `
    <div class="g7-root">
      ${g7Head(game, t.assignEyebrow)}
      <h2 class="g7-big">${esc(t.assignTitle)}</h2>
      <div class="g7-nowrange"><span>${esc(t.nowRange)}</span><strong>${game.low === game.high ? game.low : `${game.low} — ${game.high}`}</strong></div>
      <div class="g7-who-grid">
        ${choices.map((id) => `
          <button type="button" class="g7-who ${pick === id ? "picked" : ""}" onclick="g7PickTarget('${id}')">
            <span class="g7-av">${esc([...g7Nick(id)][0] || "?")}</span>${esc(g7Nick(id))}
          </button>
        `).join("")}
        ${outIds.map((id) => `
          <button type="button" class="g7-who" disabled>
            <span class="g7-av">${esc([...g7Nick(id)][0] || "?")}</span>${esc(g7Nick(id))} · ${esc(t.outTag)}
          </button>
        `).join("")}
      </div>
      <p class="g7-note">${esc(t.assignHint)}</p>
      <div class="g7-actions">
        <button type="button" class="btn btn-outline" onclick="g7CancelAssign()">${esc(t.cancel)}</button>
        <button type="button" class="btn btn-dark" onclick="g7ConfirmAssign()" ${pick ? "" : "disabled"}>${esc(pick ? t.assignTo(g7Nick(pick)) : t.pickFirst)}</button>
      </div>
    </div>
  `;
  startTimer($("#time"), game.endsAt);
}

function renderGame7Spectate(game) {
  const t = g7T();
  const waiting = game.phase === "turn";
  $("#gamePanel").innerHTML = `
    <div class="g7-root">
      ${g7Head(game, t.spectateEyebrow)}
      <h2 class="g7-big">${esc(waiting ? t.thinking(g7Nick(game.currentId)) : "")}</h2>
      ${game.bomb !== null && game.bomb !== undefined ? `
        <div class="g7-secret">
          ${g7BombSvg(40)}
          <div class="g7-secret-text">
            <div class="g7-card-eyebrow">${esc(t.onlyOut)}</div>
            <span>${esc(t.bombIs)}</span>
          </div>
          <strong>${game.bomb}</strong>
        </div>
      ` : ""}
      ${g7RangeHtml(game, { hideLabel: true, bomb: game.bomb, note: t.markerNote })}
      ${g7HistoryHtml(game)}
      <p class="g7-note g7-push">${esc(t.revive)}</p>
    </div>
  `;
  startTimer($("#time"), game.endsAt);
}

function g7BombSvg(size) {
  return `<svg width="${size}" height="${size}" viewBox="0 0 56 56" aria-hidden="true"><circle cx="25" cy="33" r="18" fill="#FFD3DD"/><rect x="19" y="11" width="12" height="7" rx="2" fill="#F7577A"/><path d="M25 11 C25 4 33 2 38 6" fill="none" stroke="#FFD3DD" stroke-width="2.5" stroke-linecap="round"/><polygon points="41,1 43,6 48,5 44,9 47,13 42,11 39,15 39,10 34,9 39,7" fill="#F2D965"/><text x="25" y="40" text-anchor="middle" font-family="Fredoka, sans-serif" font-weight="700" font-size="17" fill="#1f2740">?</text></svg>`;
}

function g7BurstSvg() {
  const pts = (cx, cy, ro, ri, n) => {
    const out = [];
    for (let i = 0; i < n * 2; i++) {
      const r = i % 2 ? ri : ro;
      const a = (-90 + (i * 180) / n) * Math.PI / 180;
      out.push(`${(cx + r * Math.cos(a)).toFixed(1)},${(cy + r * Math.sin(a)).toFixed(1)}`);
    }
    return out.join(" ");
  };
  const sparks = Array.from({ length: 12 }, (_, i) => {
    const a = (i * 30 + 15) * Math.PI / 180;
    const x1 = 130 + 112 * Math.cos(a), y1 = 130 + 112 * Math.sin(a);
    const x2 = 130 + 128 * Math.cos(a), y2 = 130 + 128 * Math.sin(a);
    return `<path class="g7-spark" style="--i:${i}" d="M${x1.toFixed(1)} ${y1.toFixed(1)}L${x2.toFixed(1)} ${y2.toFixed(1)}"></path>`;
  }).join("");
  return `
    <svg class="g7-burst" viewBox="0 0 260 260" aria-hidden="true">
      <g class="g7-sparks" fill="none" stroke="#F2D965" stroke-width="7" stroke-linecap="round">${sparks}</g>
      <polygon class="g7-burst-outer" points="${pts(130, 130, 118, 64, 16)}" fill="#F2D965" stroke="#1f2740" stroke-width="4" stroke-linejoin="round"></polygon>
      <polygon class="g7-burst-mid" points="${pts(130, 130, 92, 52, 14)}" fill="#F7577A" stroke="#1f2740" stroke-width="3" stroke-linejoin="round"></polygon>
      <polygon class="g7-burst-inner" points="${pts(130, 130, 66, 40, 12)}" fill="#FFD3DD" stroke="#1f2740" stroke-width="3" stroke-linejoin="round"></polygon>
    </svg>
  `;
}

function renderGame7Boom(game) {
  const t = g7T();
  const b = game.lastBoom || {};
  const isBomb = b.kind !== "offline";
  const name = g7Nick(b.id);
  const winner = game.roundWinnerId;
  const alive = game.alive || [];

  const viaLine = isBomb && b.via?.card === "assign"
    ? t.viaAssignBoom(g7Nick(b.via.by), name)
    : isBomb && b.auto ? t.autoBoom : "";

  const footer = winner
    ? `
      <div class="g7-next g7-next-win">
        <span>${esc(t.roundWin(g7Nick(winner)))}<br><small>${esc(game.round >= game.totalRounds ? t.lastRound : t.nextRound(game.round + 1))}</small></span>
        <strong id="g7Count"></strong>
      </div>
    `
    : `
      <div class="g7-left-label">${esc(t.left(alive.length))}</div>
      <div class="g7-alive">${alive.map((id) => `<span>${esc(g7Nick(id))}</span>`).join("")}</div>
      <div class="g7-next">
        <span>${esc(t.newBomb)}<br><small>${esc(t.startBy(g7Nick(game.nextStartId)))}</small></span>
        <strong id="g7Count"></strong>
      </div>
    `;

  $("#gamePanel").innerHTML = `
    <div class="g7-root g7-boom ${isBomb ? "" : "g7-boom-offline"}">
      <div class="eyebrow g7-boom-eyebrow">${esc(t.roundLabel(game.round, game.totalRounds))} · ${esc(t.bombInfo(b.bombIndex || game.bombIndex, alive.length).split(" · ")[0])}</div>
      ${isBomb ? `<div class="g7-burst-wrap">${g7BurstSvg()}</div>` : ""}
      <h2 class="g7-big">${esc(isBomb ? t.boomTitle(name) : t.offlineOut(name))}</h2>
      ${isBomb ? `<div class="g7-bomb-was"><span>${esc(t.bombWas)}</span><strong>${b.bomb}</strong></div>` : ""}
      ${viaLine ? `<p class="g7-via">${esc(viaLine)}</p>` : ""}
      <div class="g7-boom-foot">${footer}</div>
    </div>
  `;

  clearInterval(S.timer);
  const count = $("#g7Count");
  const tick = () => {
    if (!count) return;
    const left = Math.max(0, Math.ceil(((game.endsAt || 0) - Date.now()) / 1000));
    count.textContent = String(left);
  };
  tick();
  S.timer = setInterval(tick, 200);
}

function renderGame7Gameover(game) {
  const t = g7T();
  clearInterval(S.timer);
  const ranking = game.ranking || [];
  const top = ranking.length ? ranking[0].score : 0;
  const winners = top > 0 ? ranking.filter((p) => p.score === top) : [];
  const isHost = S.room.hostId === S.playerId;
  const rankOf = (score) => 1 + ranking.filter((p) => p.score > score).length;
  const rounds = game.winners || [];
  const crown = '<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="#7A1030" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 8l4 4 5-7 5 7 4-4-2 11H5z"></path></svg>';

  $("#gamePanel").innerHTML = `
    <div class="g7-root g7-result">
      <div class="g7-result-head">
        <div class="eyebrow">${esc(game.endedEarly ? t.endedEarly : t.roundsDone(rounds.length))}</div>
        <h2 class="g7-big">${esc(winners.length > 1 ? t.tieTitle : winners.length ? t.winTitle : t.noWinner)}</h2>
      </div>
      ${winners.length ? `
        <div class="g7-winners ${winners.length === 1 ? "single" : ""}">
          ${winners.map((p) => `
            <div class="g7-win">
              ${crown}
              <strong>${esc(g7Nick(p.id))}</strong>
              <small>${esc(t.survived(p.score))}</small>
            </div>
          `).join("")}
        </div>
      ` : ""}
      ${rounds.length ? `
        <div class="g7-section">
          <div class="eyebrow">${esc(t.perRound)}</div>
          <div class="g7-rounds">
            ${rounds.map((r) => `<div class="g7-rd">R${r.round}<span>${esc(g7Nick(r.id))}</span></div>`).join("")}
          </div>
        </div>
      ` : ""}
      <div class="g7-section">
        <div class="eyebrow">${esc(t.ranking)}</div>
        <div class="g7-rank">
          ${ranking.map((p) => `
            <div class="g7-rank-row ${winners.some((w) => w.id === p.id) ? "first" : ""} ${p.id === S.playerId ? "me" : ""}">
              <span>${rankOf(p.score)}</span><span class="g7-rank-name">${esc(p.nickname)}${p.id === S.playerId ? `（${esc(t.you)}）` : ""}</span><b>${p.score}</b>
            </div>
          `).join("")}
        </div>
      </div>
      <div class="g7-actions">
        <button type="button" class="btn btn-outline" onclick="leaveRoom()">${esc(t.lobby)}</button>
        ${isHost ? `<button type="button" class="btn btn-dark" onclick="g7Restart()">${esc(t.again)}</button>` : `<p class="g7-note">${esc(t.waitHost)}</p>`}
      </div>
    </div>
  `;
}

window.g7Guess = () => {
  const game = S.room?.gameState;
  const input = $("#g7Input");
  if (!game || !input) return;
  const n = Number(input.value);
  if (!input.value || !Number.isInteger(n) || n < game.low || n > game.high) {
    flash(`請輸入 ${game.low}–${game.high} 之間嘅整數。`);
    input.focus();
    return;
  }
  send({ type: "g7:guess", value: n });
};

window.g7UseCard = () => {
  const game = S.room?.gameState;
  if (!game || game.currentId !== S.playerId || !game.myCard) return;
  if (game.myCard === "assign") {
    S.g7Picking = true;
    S.g7Pick = null;
    renderGame7(game);
    return;
  }
  send({ type: "g7:card" });
};

window.g7PickTarget = (id) => {
  S.g7Pick = id;
  renderGame7(S.room.gameState);
};

window.g7CancelAssign = () => {
  S.g7Picking = false;
  S.g7Pick = null;
  renderGame7(S.room.gameState);
};

window.g7ConfirmAssign = () => {
  if (!S.g7Pick) return;
  send({ type: "g7:card", targetId: S.g7Pick });
  S.g7Picking = false;
};

window.g7Restart = () => {
  send({ type: "g7:restart" });
};

window.g7EndEarly = async () => {
  const ok = await askConfirm(g7T().confirmEnd);
  if (!ok) return;
  send({ type: "g7:end" });
};

/* =========================
   Game 8 · Battleship 海戰棋
========================= */

const G8_TEXT = {
  yue: {
    modes: { duel: "1v1 對決", brawl: "大亂鬥", team: "分隊" },
    modeDesc: {
      duel: "兩個人對打，打中有分，打沉晒對方艦隊生存到最後再加分",
      brawl: "每人一塊板，打沉晒就出局，生存到最後有獎勵",
      team: "系統隨機分隊，每隊共用一塊板，輪流做炮手"
    },
    styles: { sync: "同步", seq: "輪流" },
    styleDesc: {
      sync: "每輪隨機配對，60 秒內一齊揀格，一齊揭曉",
      seq: "一個接一個開炮，自己揀打邊個"
    },
    pickStyle: "大亂鬥制度",
    hostPicksStyle: "房主揀緊制度",
    onlyTwo: "只限 2 人",
    needFour: "要 4 人或以上",
    pickMode: "揀模式",
    hostPicks: "房主揀緊模式",
    nowPlayers: (n) => `而家 ${n} 人`,
    teams: { navy: "海軍", pirate: "海盜" },
    vs: "對",
    roundLabel: (r, t) => `第 ${r} / ${t} 局`,
    cycleNow: (c) => `第 ${c} 輪`,
    cycleHint: (c, h) => `第 ${c} 輪 · 第 ${h} 輪起白熱化`,
    hotBanner: "白熱化 · 思考時間減半 · 每輪完結空襲",
    hotEarly: "一局玩咗 5 分鐘仲未有人出局，會提早白熱化",
    placeTitle: "擺好你嘅船",
    placeTeamTitle: "擺好你負責嘅船",
    placeHint: "將下面嘅船拖上棋盤；撳一下棋盤上嘅船，船尾會出旋轉掣",
    dragMe: "拖我",
    cantPlace: "呢度擺唔到",
    rotate: "旋轉",
    random: "隨機擺",
    ready: "準備好",
    unready: "取消準備",
    readyCount: (a, b) => `${a} / ${b} 準備好 · 全部準備好就即刻開始`,
    teammateShip: (n) => `${n} 負責`,
    picked: "揀咗",
    yourTurn: "輪到你開炮！",
    yourShooter: "輪到你做炮手！",
    shooterIs: (n) => `${n} 做炮手`,
    thinking: (n) => `${n} 諗緊…`,
    enemyFiring: (t) => `${t} 開緊炮…`,
    whoTarget: "打邊個？",
    waters: (n) => `${n} 嘅海域`,
    yourWaters: "你嘅海域",
    teamWaters: (t) => `${t} 嘅海域（你哋隊）`,
    viewOwn: "睇自己塊板",
    viewEnemy: "睇對手塊板",
    fire: (cell) => `開炮 ${cell}`,
    fireCard: (card, cell) => `用${card} ${cell}`,
    pickCell: "揀一格先",
    pickRow: "揀一行",
    pingHint: "撳格仔標記想打嘅位，淨係隊友睇到",
    pingLegend: "隊友標記",
    pinged: (n, cell) => `${n} 標咗 ${cell}`,
    cards: { radar: "雷達", cross: "十字炮", torpedo: "魚雷", shield: "防護罩" },
    cardDesc: { radar: "睇 3×3 範圍有幾多格有船", cross: "一次打 5 格", torpedo: "揀一行，打到中為止", shield: "揀一隻自己嘅船，擋一輪所有攻擊" },
    cardKind: { radar: "攻擊", cross: "攻擊", torpedo: "攻擊", shield: "防守" },
    yourCard: "你嘅道具",
    teamCards: "隊伍道具 · 炮手先用得",
    noCard: "道具已經用晒",
    use: "使用",
    cancel: "取消",
    shieldPick: "保護邊隻船？",
    shieldOn: (s) => `${s} 開咗防護罩`,
    shieldSeq: "維持到你下次開炮之前，對手睇唔到",
    shieldTeam: "維持到你哋隊下次開炮之前，對手睇唔到",
    shieldSync: "維持到今輪揭曉，對手睇唔到",
    shieldFree: "唔使犧牲開炮",
    shipsLeft: (a, b) => `剩 ${a} / ${b} 隻`,
    out: "出局",
    sunkTag: "已擊沉",
    myFleet: "你嘅艦隊",
    lastShot: (n, cell, res) => `${n} 打 ${cell} · ${res}`,
    lastCard: (n, card, cell) => `${n} 用${card}打 ${cell}`,
    lastRadar: (n, cell, k) => `${n} 用雷達掃 ${cell} 附近：${k} 格有船`,
    lastRadarOther: (n) => `${n} 用咗雷達`,
    res: { hit: "擊中", miss: "射空", blocked: "被擋" },
    sunk: (s) => `擊沉${s}！`,
    auto: "（超時）",
    air: (n) => `空襲炸中 ${n} 嘅船！`,
    airMiss: "空襲冇炸中任何船",
    airBlocked: "空襲被防護罩擋咗",
    toast: {
      miss: "射空",
      hit: "擊中！",
      sunk: (n, s) => `擊沉${n}嘅${s}！`,
      blocked: "被防護罩擋咗！",
      blockedSub: (n) => `${n}嘅船開咗防護罩`,
      myBlock: (n) => `你嘅防護罩擋咗${n}一炮！`,
      radar: (k) => `雷達：${k} 格有船`,
      shot: (who, target, cell) => `${who}打${target} ${cell}`
    },
    drawTitle: "抽道具！",
    drawHint: (n) => `拉一下老虎機，抽 ${n} 件道具帶落場`,
    drawTeamHint: (n, k) => `每人拉一次抽 ${n} 件，抽完全隊投票揀 ${k} 件帶落場`,
    drawGot: "抽到呢啲道具，擺船時諗下點用",
    drawTeamGot: "抽到喇！等隊友抽完就投票",
    teamDrawn: "你哋隊抽到嘅道具",
    notYet: "未抽",
    voteTitle: "投票揀道具",
    voteHint: "每人揀 3 件，最多票嘅 3 件全隊帶落場（同票隨機）",
    voteResult: "入選道具",
    voteResultHint: "就係呢 3 件，跟住去擺船",
    voteIn: "入選",
    votesUnit: "票",
    drawnBy: (n) => `${n} 抽到`,
    voteConfirm: (k) => `確定（${k} / 3）`,
    voteWait: "已確定，等隊友…",
    voteWho: "隊友投票",
    voteMax: "最多揀 3 件，撳返已揀嘅可以取消",
    pull: "拉！",
    drawSpinning: "轉緊…",
    drawAuto: "時間到會自動幫你拉",
    drawDone: "抽咗",
    drawWho: "邊個抽咗",
    myItems: "你帶落場嘅道具",
    teamItems: "隊伍帶落場嘅道具",
    syncTitle: "揀格開炮！",
    syncTarget: (n) => `今輪你打：${n}`,
    syncSub: "系統隨機配對 · 每人打一個、亦只被一個人打",
    pickCount: (a, b) => `${a} / ${b} 已確定`,
    confirmFire: (cell) => `確定開炮 ${cell}`,
    confirmCard: (card, cell) => `確定用${card} ${cell}`,
    picked2: "已確定，等其他人…",
    myPickLine: (cell) => `你揀咗 ${cell}`,
    syncWait: "等其他人揀格…",
    outWatch: "你已經出局，睇住其他人打",
    revealTitle: (c) => `第 ${c} 輪 · 揭曉`,
    revealList: "今輪結果",
    pairLine: (a, b) => `${a} → ${b}`,
    resShort: { miss: "射空", hit: "擊中", blocked: "被擋", radar: "雷達", sunk: (s) => `擊沉${s}` },
    roundWin: (n) => `${n} 生存到最後！`,
    roundDraw: "同歸於盡！呢局冇存活獎勵",
    drawChip: "平手",
    roundWinTeam: (t) => `${t} 贏咗呢局！`,
    surviveBonus: (n) => `存活獎勵 +${n}`,
    nextRound: (r) => `第 ${r} 局準備開始`,
    lastRound: "最後一局完結",
    roundsDone: (n) => `${n} 局完結`,
    endedEarly: "提前結算",
    winTitle: (n) => `贏家：${n}`,
    tieTitle: "並列第一！",
    teamWin: (t) => `${t}勝利！`,
    teamTie: "平手！",
    noWinner: "未有人得分",
    perRound: "每局生存到最後",
    ranking: "總分排名",
    thisRound: "今局得分",
    totalLbl: "總分",
    myScore: (n) => `總分 ${n}`,
    breakdown: (h, s, b) => `打中分 ${h} · 存活 ×${s}${s ? `（+${b}）` : ""}`,
    scoreRule: "打中分 = 船格數 × 10 ＋ 早段加分（第 1 輪 +30，每輪少 3）· 每局生存到最後 +200",
    titles: { sharp: "神射手", sinker: "擊沉王", unlucky: "最唔好彩" },
    titleVal: { sharp: (p) => `命中率 ${p}%`, sinker: (n) => `擊沉 ${n} 隻`, unlucky: (n) => `被空襲中 ${n} 次` },
    youAre: (t) => `你係${t}`,
    yourTeamWon: "你嘅隊伍贏咗！",
    revenge: "下次報仇！",
    again: "再玩一場",
    waitHost: "等房主決定再玩一場",
    lobby: "返大廳",
    you: "你",
    shooterTag: "炮手",
    confirmEnd: "肯定提前結算？之後就唔可以再繼續呢場。",
    settingsNote: "每局大約 5–10 分鐘，人越多越耐"
  },
  zh: {
    modes: { duel: "1v1 對決", brawl: "大亂鬥", team: "分隊" },
    modeDesc: {
      duel: "兩人對戰，命中得分，擊沉對方整支艦隊撐到最後再加分",
      brawl: "每人一塊海域，船全沉就出局，撐到最後有獎勵",
      team: "系統隨機分隊，每隊共用一塊海域，輪流當砲手"
    },
    styles: { sync: "同步", seq: "輪流" },
    styleDesc: {
      sync: "每輪隨機配對，60 秒內一起選格，一起揭曉",
      seq: "一個接一個開砲，自己選要打誰"
    },
    pickStyle: "大亂鬥制度",
    hostPicksStyle: "房主正在選擇制度",
    onlyTwo: "限 2 人",
    needFour: "需要 4 人以上",
    pickMode: "選擇模式",
    hostPicks: "房主正在選擇模式",
    nowPlayers: (n) => `目前 ${n} 人`,
    teams: { navy: "海軍", pirate: "海盜" },
    vs: "對",
    roundLabel: (r, t) => `第 ${r} / ${t} 局`,
    cycleNow: (c) => `第 ${c} 輪`,
    cycleHint: (c, h) => `第 ${c} 輪 · 第 ${h} 輪起白熱化`,
    hotBanner: "白熱化 · 思考時間減半 · 每輪結束空襲",
    hotEarly: "一局進行 5 分鐘仍沒有人出局，會提早進入白熱化",
    placeTitle: "擺好你的船",
    placeTeamTitle: "擺好你負責的船",
    placeHint: "把下方的船拖到棋盤上；點一下棋盤上的船，船尾會出現旋轉鈕",
    dragMe: "拖曳",
    cantPlace: "這裡放不下",
    rotate: "旋轉",
    random: "隨機擺放",
    ready: "準備好了",
    unready: "取消準備",
    readyCount: (a, b) => `${a} / ${b} 準備好 · 全部準備好就馬上開始`,
    teammateShip: (n) => `${n} 負責`,
    picked: "已選",
    yourTurn: "輪到你開砲！",
    yourShooter: "輪到你當砲手！",
    shooterIs: (n) => `${n} 當砲手`,
    thinking: (n) => `${n} 思考中…`,
    enemyFiring: (t) => `${t} 正在開砲…`,
    whoTarget: "要打誰？",
    waters: (n) => `${n} 的海域`,
    yourWaters: "你的海域",
    teamWaters: (t) => `${t} 的海域（你們隊）`,
    viewOwn: "看自己的海域",
    viewEnemy: "看對手的海域",
    fire: (cell) => `開砲 ${cell}`,
    fireCard: (card, cell) => `用${card} ${cell}`,
    pickCell: "先選一格",
    pickRow: "選一行",
    pingHint: "點格子標記想打的位置，只有隊友看得到",
    pingLegend: "隊友標記",
    pinged: (n, cell) => `${n} 標記了 ${cell}`,
    cards: { radar: "雷達", cross: "十字砲", torpedo: "魚雷", shield: "防護罩" },
    cardDesc: { radar: "看 3×3 範圍內有幾格有船", cross: "一次打 5 格", torpedo: "選一行，打到命中為止", shield: "選一艘自己的船，擋下一輪所有攻擊" },
    cardKind: { radar: "攻擊", cross: "攻擊", torpedo: "攻擊", shield: "防守" },
    yourCard: "你的道具",
    teamCards: "隊伍道具 · 只有砲手能用",
    noCard: "道具已經用完",
    use: "使用",
    cancel: "取消",
    shieldPick: "要保護哪艘船？",
    shieldOn: (s) => `${s} 已開啟防護罩`,
    shieldSeq: "維持到你下次開砲之前，對手看不到",
    shieldTeam: "維持到你們隊下次開砲之前，對手看不到",
    shieldSync: "維持到這一輪揭曉，對手看不到",
    shieldFree: "不必犧牲開砲",
    shipsLeft: (a, b) => `剩 ${a} / ${b} 艘`,
    out: "出局",
    sunkTag: "已擊沉",
    myFleet: "你的艦隊",
    lastShot: (n, cell, res) => `${n} 打 ${cell} · ${res}`,
    lastCard: (n, card, cell) => `${n} 用${card}打 ${cell}`,
    lastRadar: (n, cell, k) => `${n} 用雷達掃描 ${cell} 附近：${k} 格有船`,
    lastRadarOther: (n) => `${n} 使用了雷達`,
    res: { hit: "命中", miss: "落空", blocked: "被擋" },
    sunk: (s) => `擊沉${s}！`,
    auto: "（逾時）",
    air: (n) => `空襲炸中 ${n} 的船！`,
    airMiss: "空襲沒有炸中任何船",
    airBlocked: "空襲被防護罩擋下",
    toast: {
      miss: "落空",
      hit: "命中！",
      sunk: (n, s) => `擊沉${n}的${s}！`,
      blocked: "被防護罩擋下了！",
      blockedSub: (n) => `${n}的船開了防護罩`,
      myBlock: (n) => `你的防護罩擋下了${n}一砲！`,
      radar: (k) => `雷達：${k} 格有船`,
      shot: (who, target, cell) => `${who}打${target} ${cell}`
    },
    drawTitle: "抽道具！",
    drawHint: (n) => `拉一下拉霸，抽 ${n} 件道具帶上場`,
    drawTeamHint: (n, k) => `每人拉一次抽 ${n} 件，抽完全隊投票選 ${k} 件帶上場`,
    drawGot: "抽到這些道具，擺船時想想怎麼用",
    drawTeamGot: "抽到了！等隊友抽完就投票",
    teamDrawn: "你們隊抽到的道具",
    notYet: "未抽",
    voteTitle: "投票選道具",
    voteHint: "每人選 3 件，票數最多的 3 件全隊帶上場（同票隨機）",
    voteResult: "入選道具",
    voteResultHint: "就是這 3 件，接著去擺船",
    voteIn: "入選",
    votesUnit: "票",
    drawnBy: (n) => `${n} 抽到`,
    voteConfirm: (k) => `確定（${k} / 3）`,
    voteWait: "已確定，等待隊友…",
    voteWho: "隊友投票",
    voteMax: "最多選 3 件，再點一次已選的可以取消",
    pull: "拉！",
    drawSpinning: "轉動中…",
    drawAuto: "時間到會自動幫你拉",
    drawDone: "已抽",
    drawWho: "誰抽了",
    myItems: "你帶上場的道具",
    teamItems: "隊伍帶上場的道具",
    syncTitle: "選格開砲！",
    syncTarget: (n) => `這一輪你打：${n}`,
    syncSub: "系統隨機配對 · 每人打一個，也只會被一個人打",
    pickCount: (a, b) => `${a} / ${b} 已確定`,
    confirmFire: (cell) => `確定開砲 ${cell}`,
    confirmCard: (card, cell) => `確定用${card} ${cell}`,
    picked2: "已確定，等待其他人…",
    myPickLine: (cell) => `你選了 ${cell}`,
    syncWait: "等待其他人選格…",
    outWatch: "你已經出局，看其他人對戰",
    revealTitle: (c) => `第 ${c} 輪 · 揭曉`,
    revealList: "這一輪結果",
    pairLine: (a, b) => `${a} → ${b}`,
    resShort: { miss: "落空", hit: "命中", blocked: "被擋", radar: "雷達", sunk: (s) => `擊沉${s}` },
    roundWin: (n) => `${n} 撐到最後！`,
    roundDraw: "同歸於盡！這一局沒有存活獎勵",
    drawChip: "平手",
    roundWinTeam: (t) => `${t} 贏得這一局！`,
    surviveBonus: (n) => `存活獎勵 +${n}`,
    nextRound: (r) => `第 ${r} 局準備開始`,
    lastRound: "最後一局結束",
    roundsDone: (n) => `${n} 局結束`,
    endedEarly: "提前結算",
    winTitle: (n) => `贏家：${n}`,
    tieTitle: "並列第一！",
    teamWin: (t) => `${t}勝利！`,
    teamTie: "平手！",
    noWinner: "還沒有人得分",
    perRound: "每局撐到最後",
    ranking: "總分排名",
    thisRound: "這一局得分",
    totalLbl: "總分",
    myScore: (n) => `總分 ${n}`,
    breakdown: (h, s, b) => `命中分 ${h} · 存活 ×${s}${s ? `（+${b}）` : ""}`,
    scoreRule: "命中分 = 船格數 × 10 ＋ 前段加分（第 1 輪 +30，每輪少 3）· 每局撐到最後 +200",
    titles: { sharp: "神射手", sinker: "擊沉王", unlucky: "最倒楣" },
    titleVal: { sharp: (p) => `命中率 ${p}%`, sinker: (n) => `擊沉 ${n} 艘`, unlucky: (n) => `被空襲命中 ${n} 次` },
    youAre: (t) => `你是${t}`,
    yourTeamWon: "你的隊伍贏了！",
    revenge: "下次再報仇！",
    again: "再玩一場",
    waitHost: "等房主決定要不要再玩一場",
    lobby: "回大廳",
    you: "你",
    shooterTag: "砲手",
    confirmEnd: "確定提前結算？之後就不能再繼續這一場。",
    settingsNote: "每局大約 5–10 分鐘，人越多越久"
  }
};

const G8_LETTERS = "ABCDEFGH";
const G8_ICONS = {
  anchor: '<circle cx="12" cy="5" r="2.5"></circle><path d="M12 7.5V21M7 11h10M4 14c0 4 4 7 8 7s8-3 8-7"></path>',
  skull: '<path d="M12 3c-4 0-6.5 2.6-6.5 6 0 2 1 3.4 2.5 4.2V16h8v-2.8c1.5-.8 2.5-2.2 2.5-4.2 0-3.4-2.5-6-6.5-6z"></path><circle cx="9.5" cy="9.5" r="1.3" fill="currentColor"></circle><circle cx="14.5" cy="9.5" r="1.3" fill="currentColor"></circle><path d="M10 16v2M14 16v2M4 19l16 2M20 19L4 21"></path>',
  radar: '<circle cx="12" cy="12" r="9"></circle><circle cx="12" cy="12" r="4"></circle><path d="M12 12l6-6"></path>',
  shield: '<path d="M12 3l7 3v5c0 4.5-3 8-7 10-4-2-7-5.5-7-10V6z"></path><path d="M8.5 12.5c1.2 1 2.3 1 3.5 0s2.3-1 3.5 0"></path><path d="M8.5 9.5c1.2 1 2.3 1 3.5 0s2.3-1 3.5 0"></path>',
  aim: '<circle cx="12" cy="12" r="6"></circle><path d="M12 2v5M12 17v5M2 12h5M17 12h5"></path>',
  x: '<path d="M6 6l12 12M18 6L6 18"></path>',
  fire: '<path d="M12 3c1 4 5 5 5 10a5 5 0 0 1-10 0c0-2 1-3 2-4 0 2 1 3 2 3 0-3-1-5 1-9z"></path>',
  rotate: '<path d="M20 12a8 8 0 1 1-2.3-5.6M20 4v5h-5"></path>',
  shuffle: '<path d="M3 7h4l10 10h4M3 17h4l3-3M14 10l3-3h4M18 4l3 3-3 3M18 14l3 3-3 3"></path>'
};
const G8_MEDALS = {
  sharp: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#1f2740" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="7"></circle><circle cx="12" cy="12" r="2" fill="#1f2740"></circle><path d="M12 1.5v5M12 17.5v5M1.5 12h5M17.5 12h5"></path></svg>',
  sinker: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#1f2740" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.5 14.5L16 7l2.2 3.6-12.5 7.5z"></path><path d="M18.2 10.6l1.6-1-2.2-3.6-1.6 1"></path><circle cx="8" cy="17" r="3.5"></circle><circle cx="8" cy="17" r="1" fill="#1f2740"></circle><path d="M13 21H3"></path><circle cx="21" cy="3.5" r="1.6" fill="#1f2740"></circle></svg>',
  unlucky: '<svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="14" r="7.5" fill="#1f2740"></circle><rect x="13" y="4.8" width="5" height="3.8" rx="1" transform="rotate(40 15.5 6.7)" fill="#1f2740"></rect><path d="M17.2 4.6c.9-1.9 2.7-2.4 4.2-1.5" fill="none" stroke="#1f2740" stroke-width="1.8" stroke-linecap="round"></path><circle cx="21.4" cy="3.1" r="1.5" fill="#FF7A59"></circle><circle cx="8.2" cy="11.2" r="1.7" fill="#FEFEF2" opacity=".75"></circle></svg>'
};

function g8T() {
  return G8_TEXT[S.room?.language === "zh" ? "zh" : "yue"];
}

function g8Icon(name, size = 20, extra = "") {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" ${extra}>${G8_ICONS[name] || ""}</svg>`;
}

// 道具圖示：十字炮同魚雷用實心物件，雷達同防護罩用線條。
function g8CardIcon(card, size = 22) {
  if (card === "cross") {
    return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" aria-hidden="true"><g fill="currentColor"><circle cx="12" cy="12" r="4.2"/><circle cx="12" cy="4" r="3"/><circle cx="12" cy="20" r="3"/><circle cx="4" cy="12" r="3"/><circle cx="20" cy="12" r="3"/></g><g fill="#FEFEF2" opacity=".7"><circle cx="10.6" cy="10.6" r="1.2"/><circle cx="11.2" cy="3.2" r=".8"/><circle cx="11.2" cy="19.2" r=".8"/><circle cx="3.2" cy="11.2" r=".8"/><circle cx="19.2" cy="11.2" r=".8"/></g></svg>`;
  }
  if (card === "torpedo") {
    return `<svg width="${Math.round(size * 1.15)}" height="${Math.round(size * 1.15)}" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 9.4h11.2c3.6 0 5.8 1.2 6.3 2.6-.5 1.4-2.7 2.6-6.3 2.6H5z" fill="currentColor"/><path d="M5.6 9.4L2.6 6.6h1.6l3 2.8zM5.6 14.6l-3 2.8h1.6l3-2.8z" fill="currentColor"/><rect x="1.4" y="10.6" width="3.4" height="2.8" rx=".8" fill="currentColor"/><rect x="12" y="9.4" width="1.4" height="5.2" fill="#F2D965"/><path d="M7.5 10.8h3.6" stroke="#FEFEF2" stroke-width=".9" stroke-linecap="round" opacity=".7"/></svg>`;
  }
  return g8Icon(card, size, 'stroke-width="2.3"');
}

function g8Nick(id) {
  if (id && id === S.playerId) return g8T().you;
  return S.room?.players?.find((p) => p.id === id)?.nickname || "玩家";
}

function g8KeyName(game, key) {
  if (game.mode === "team") return g8T().teams[key] || key;
  return g8Nick(key);
}

function g8Cell(r, c) {
  return `${G8_LETTERS[c]}${r + 1}`;
}

function g8Badge(team, size = 30) {
  return `<span class="g8-badge g8-badge-${team}" style="width:${size}px;height:${size}px">${g8Icon(team === "navy" ? "anchor" : "skull", Math.round(size * 0.6))}</span>`;
}

function g8ShipStrip(board, game) {
  const t = g8T();
  const defs = game.size === 6 ? [[3, "巡洋艦"], [2, "驅逐艦"], [2, "巡邏艇"]] : [[4, "戰艦"], [3, "巡洋艦"], [3, "潛艇"], [2, "驅逐艦"]];
  const sunkLeft = (board.ships || []).filter((s) => s.sunk);
  return `<div class="g8-fleet">${defs.map(([len, name]) => {
    const idx = sunkLeft.findIndex((s) => s.name === name);
    const dead = idx >= 0;
    if (dead) sunkLeft.splice(idx, 1);
    return `<span class="g8-fl ${dead ? "dead" : ""}"><span class="g8-fl-art" style="--len:${len}">${g8ShipArt(name, len, false)}</span>${esc(name)}${dead ? " · " + esc(t.sunkTag) : ""}</span>`;
  }).join("")}</div>`;
}

function g8Head(game, eyebrow, title) {
  const t = g8T();
  let teamLine = "";
  if (game.mode === "team" && game.myKey) {
    teamLine = `<div class="g8-vs">${g8Badge(game.myKey)}<span>${esc(t.teams[game.myKey])}</span><span class="g8-vs-x">${esc(t.vs)}</span>${g8Badge(game.myKey === "navy" ? "pirate" : "navy")}<span>${esc(t.teams[game.myKey === "navy" ? "pirate" : "navy"])}</span></div>`;
  } else if (game.mode === "duel" && game.sides) {
    const ids = Object.keys(game.sides).sort((a, b) => (a === game.myKey ? -1 : b === game.myKey ? 1 : 0));
    teamLine = `<div class="g8-vs">${ids.map((id, i) => `${i ? `<span class="g8-vs-x">${esc(t.vs)}</span>` : ""}${g8Badge(game.sides[id])}<span>${esc(t.teams[game.sides[id]])} · ${esc(g8Nick(id))}</span>`).join("")}</div>`;
  }
  return `
    <div class="g8-head">
      <div>
        ${teamLine}
        <div class="eyebrow">${esc(eyebrow)}</div>
        <h2 class="g8-big">${esc(title)}</h2>
      </div>
      ${game.endsAt && game.phase !== "gameover" ? `<div id="time" class="timer"></div>` : ""}
    </div>
  `;
}

function g8EvResult(e) {
  const t = g8T();
  const cells = e.cells || [];
  if (e.card === "radar") return t.resShort.radar;
  const sunk = cells.filter((x) => x.sunk).map((x) => x.sunk);
  if (sunk.length) return t.resShort.sunk(sunk.join("、"));
  const hits = cells.filter((x) => x.res === "hit").length;
  if (hits) return t.resShort.hit + (hits > 1 ? ` ×${hits}` : "");
  if (cells.some((x) => x.res === "blocked")) return t.resShort.blocked;
  return t.resShort.miss;
}

function g8AirHtml(game) {
  const t = g8T();
  if (!game.airLog) return "";
  const hit = game.airLog.filter((x) => x.res === "hit");
  const blocked = game.airLog.some((x) => x.res === "blocked");
  const text = hit.length ? t.air(hit.map((x) => g8KeyName(game, x.board)).join("、")) : blocked ? t.airBlocked : t.airMiss;
  return `<div class="g8-log air"><span>${esc(text)}</span>${g8Icon("fire", 16)}</div>`;
}

function g8LastHtml(game) {
  const t = g8T();
  const L = game.last;
  const rows = [];
  if (L) {
    const who = g8Nick(L.by);
    let text;
    if (L.card === "radar") {
      text = L.key === game.myKey && L.radar !== null && L.radar !== undefined ? t.lastRadar(who, g8Cell(L.r, L.c), L.radar) : t.lastRadarOther(who);
    } else if (L.card) {
      text = t.lastCard(who, t.cards[L.card], L.card === "torpedo" ? `${L.r + 1}` : g8Cell(L.r, L.c));
    } else {
      const res = L.cells?.[0]?.res;
      text = t.lastShot(who, g8Cell(L.r, L.c), res ? t.res[res] : "");
    }
    if (game.mode === "brawl" && L.target) text += ` → ${g8KeyName(game, L.target)}`;
    const sunk = (L.cells || []).some((x) => x.sunk);
    const tag = L.card && L.card !== "radar" ? g8EvResult(L) : sunk ? g8EvResult(L) : "";
    rows.push(`<div class="g8-log ${sunk ? "boom" : ""}"><span>${esc(text)}${L.auto ? esc(t.auto) : ""}</span>${tag ? `<b>${esc(tag)}</b>` : ""}</div>`);
  }
  rows.push(g8AirHtml(game));
  return rows.join("");
}

/* 細字提示：每次開炮之後喺畫面頂彈出，幾秒後自動消失。 */
function g8Toast(text, kind = "miss", sub = "") {
  let box = document.getElementById("g8Toasts");
  if (!box) {
    box = document.createElement("div");
    box.id = "g8Toasts";
    box.setAttribute("aria-live", "polite");
    document.body.appendChild(box);
  }
  const el = document.createElement("div");
  el.className = `g8-toast t-${kind}`;
  el.innerHTML = `<b>${esc(text)}</b>${sub ? `<small>${esc(sub)}</small>` : ""}`;
  box.appendChild(el);
  setTimeout(() => el.classList.add("out"), 2600);
  setTimeout(() => el.remove(), 3000);
}

const G8_FX_MS = 2600;

// 新嘅開炮結果：彈提示、記低特效（每次只播一次）。
function g8TrackEvents(game) {
  const t = g8T();
  if (S.g8EvRoom !== S.room?.code) {
    S.g8EvRoom = S.room?.code;
    S.g8EvSeen = undefined;
    S.g8AirSeen = undefined;
  }
  const evs = [];
  if (game.last) evs.push(game.last);
  for (const e of game.reveal || []) evs.push(e);
  const maxSeq = evs.reduce((m, e) => Math.max(m, e.seq || 0), 0);
  const firstRun = S.g8EvSeen === undefined;
  const fresh = firstRun ? [] : evs.filter((e) => (e.seq || 0) > S.g8EvSeen);
  S.g8EvSeen = Math.max(S.g8EvSeen || 0, maxSeq);
  const airKey = game.airLog ? `${game.round}:${game.cycle}` : null;
  const freshAir = airKey && airKey !== S.g8AirSeen && !firstRun ? game.airLog : [];
  if (airKey) S.g8AirSeen = airKey;
  if (!fresh.length && !freshAir.length) return;

  const now = Date.now();
  S.g8Fx = { events: fresh, air: freshAir, until: now + G8_FX_MS };
  const me = game.myKey;
  for (const e of fresh) {
    const cells = e.cells || [];
    if (me && e.key === me) {
      if (e.card === "radar") {
        if (e.radar !== null && e.radar !== undefined) g8Toast(t.toast.radar(e.radar), "self");
      } else {
        const tname = g8KeyName(game, e.target);
        const sunk = cells.filter((x) => x.sunk);
        const hit = cells.some((x) => x.res === "hit");
        const blocked = cells.some((x) => x.res === "blocked");
        const pts = cells.reduce((a, x) => a + (x.pts || 0), 0);
        const sub = t.toast.shot(g8Nick(e.by), tname, e.card === "torpedo" ? `${e.r + 1}` : g8Cell(e.r, e.c)) + (pts ? ` · +${pts}` : "");
        if (sunk.length) g8Toast(sunk.map((x) => t.toast.sunk(tname, x.sunk)).join(" "), "sunk", sub);
        else if (hit) g8Toast(t.toast.hit, "hit", sub);
        if (blocked) g8Toast(t.toast.blocked, "block", t.toast.blockedSub(tname));
        if (!sunk.length && !hit && !blocked) g8Toast(t.toast.miss, "miss", sub);
      }
      // 輪流制：自己開完炮，留喺對手塊板一陣，睇清楚結果先轉返。
      if (game.style !== "sync" && game.mode !== "brawl") {
        S.g8Hold = { board: e.target, until: now + 1900 };
        setTimeout(() => { if (S.room?.gameState?.phase === "turn" && !S.g8Dragging) renderGame8(S.room.gameState); }, 1950);
      }
    }
    if (me && e.target === me && cells.some((x) => x.res === "blocked")) g8Toast(t.toast.myBlock(g8Nick(e.by)), "self");
    // 被人打：先喺自己塊板睇一陣結果，再轉去對手塊板
    if (me && e.target === me && e.card !== "radar" && game.style !== "sync" && game.mode !== "brawl") {
      S.g8Hold = { board: me, until: now + 1500 };
      setTimeout(() => { if (S.room?.gameState?.phase === "turn" && !S.g8Dragging) renderGame8(S.room.gameState); }, 1550);
    }
  }
  if (me && freshAir.some((a) => a.board === me && a.res === "blocked")) g8Toast(t.toast.myBlock(lz("空襲", "空襲")), "self");
}

// 某塊板要播嘅特效
function g8FxFor(boardId) {
  const F = S.g8Fx;
  if (!F || Date.now() > F.until) return [];
  const size = S.room?.gameState?.size || 8;
  const out = [];
  for (const e of F.events) {
    if (e.target !== boardId) continue;
    if (e.card === "radar") { out.push({ kind: "radar", r: e.r, c: e.c, count: e.radar }); continue; }
    const cells = e.cells || [];
    if (e.card === "torpedo" && cells.length) {
      const last = cells[cells.length - 1];
      const dur = Math.max(0.35, ((last.c + 1) / size) * 0.9);
      out.push({ kind: "wake", r: e.r, c: last.c, dur });
      for (const x of cells) out.push({ kind: "cell", r: x.r, c: x.c, res: x.res, d: ((x.c + 1) / size) * 0.9 });
    } else {
      cells.forEach((x, i) => out.push({ kind: "cell", r: x.r, c: x.c, res: x.res, d: e.card === "cross" ? i * 0.28 : 0 }));
    }
  }
  for (const a of F.air || []) if (a.board === boardId) out.push({ kind: "cell", r: a.r, c: a.c, res: a.res, d: 0.3, air: true });
  return out;
}

function renderGame8(game) {
  const shell = $("#gameShell");
  const panel = $("#gamePanel");
  if (S.g8Dragging) return; // 拖緊船：放手先重畫
  let team = "";
  if (game.mode === "team") {
    if (game.phase === "gameover") {
      const n = game.scores?.navy?.total || 0, p = game.scores?.pirate?.total || 0;
      team = n > p ? "navy" : p > n ? "pirate" : "tie";
    } else team = game.myKey || "";
  } else if (game.mode === "duel") {
    if (game.phase === "gameover") {
      const rk = game.ranking || [];
      team = rk.length > 1 && rk[0].score > rk[1].score ? g8SideOf(game, rk[0].id) || "tie" : "tie";
    } else team = g8SideOf(game, game.myKey) || "";
  }
  if (shell) shell.dataset.g8team = team;
  panel?.classList.toggle("g8-hot", !!game.hot && (game.phase === "turn" || game.phase === "pick"));
  if (game.phase !== "gameover" && game.phase !== "placing" && game.phase !== "draw" && game.phase !== "ballot") g8TrackEvents(game);

  if (game.phase === "draw") return renderGame8Draw(game);
  if (game.phase === "ballot") return renderGame8Ballot(game);
  if (game.phase === "placing") return renderGame8Placing(game);
  if (game.phase === "turn") return renderGame8Turn(game);
  if (game.phase === "pick") return renderGame8Pick(game);
  if (game.phase === "reveal") return renderGame8Reveal(game);
  if (game.phase === "roundover") return renderGame8RoundOver(game);
  if (game.phase === "gameover") return renderGame8Gameover(game);
}

// 每種船嘅俯視圖：橫向畫（船頭向右），直擺時轉 90 度。
const G8_SHIP_KIND = { "戰艦": "battleship", "巡洋艦": "cruiser", "潛艇": "sub", "驅逐艦": "destroyer", "巡邏艇": "patrol" };

function g8ShipArt(name, len, vertical) {
  const kind = G8_SHIP_KIND[name] || "cruiser";
  const W = len * 100;
  const ink = "#1f2740";
  const hull = "#EEF2FB";
  const deck = "#C9D6F2";
  const turret = (x) => `<g><path d="M${x} 50h34" stroke="${ink}" stroke-width="9" stroke-linecap="round"/><circle cx="${x}" cy="50" r="15" fill="#8EA2CF" stroke="${ink}" stroke-width="5"/></g>`;
  let body = "";
  if (kind === "sub") {
    body = `
      <rect x="8" y="26" width="${W - 16}" height="48" rx="24" fill="#3A4766" stroke="${ink}" stroke-width="6"/>
      <rect x="${W * 0.42}" y="34" width="${W * 0.2}" height="32" rx="12" fill="#6B7DA6" stroke="${ink}" stroke-width="5"/>
      <path d="M${W * 0.52} 50h${W * 0.16}" stroke="#F2D965" stroke-width="6" stroke-linecap="round"/>
      <path d="M22 50h${W * 0.14}" stroke="#6B7DA6" stroke-width="6" stroke-linecap="round"/>`;
  } else {
    const top = kind === "destroyer" || kind === "patrol" ? 28 : 20;
    const bot = 100 - top;
    body = `<path d="M14 ${top + 8}Q14 ${top} 26 ${top}H${W - 44}Q${W - 6} 50 ${W - 44} ${bot}H26Q14 ${bot} 14 ${bot - 8}Z" fill="${hull}" stroke="${ink}" stroke-width="6" stroke-linejoin="round"/>`;
    if (kind === "battleship") {
      body += turret(W * 0.16) + turret(W * 0.66) +
        `<rect x="${W * 0.3}" y="32" width="${W * 0.2}" height="36" rx="6" fill="${deck}" stroke="${ink}" stroke-width="5"/>
         <circle cx="${W * 0.4}" cy="50" r="7" fill="#F2D965" stroke="${ink}" stroke-width="3"/>` + turret(W * 0.82);
    } else if (kind === "cruiser") {
      body += turret(W * 0.2) + turret(W * 0.72) +
        `<rect x="${W * 0.38}" y="34" width="${W * 0.18}" height="32" rx="6" fill="${deck}" stroke="${ink}" stroke-width="5"/>
         <path d="M${W * 0.47} 50l18-8v16z" fill="#F2D965" stroke="${ink}" stroke-width="3" stroke-linejoin="round"/>`;
    } else if (kind === "destroyer") {
      body += `<rect x="${W * 0.18}" y="38" width="${W * 0.26}" height="24" rx="5" fill="${deck}" stroke="${ink}" stroke-width="5"/>` + turret(W * 0.66);
    } else {
      body += `<rect x="${W * 0.2}" y="36" width="${W * 0.34}" height="28" rx="8" fill="${deck}" stroke="${ink}" stroke-width="5"/>
        <path d="M${W * 0.2} 50h${W * 0.34}" stroke="#F2D965" stroke-width="5"/>
        <circle cx="${W * 0.74}" cy="50" r="7" fill="${ink}"/>`;
    }
  }
  if (!vertical) return `<svg viewBox="0 0 ${W} 100" preserveAspectRatio="none" aria-hidden="true">${body}</svg>`;
  return `<svg viewBox="0 0 100 ${W}" preserveAspectRatio="none" aria-hidden="true"><g transform="translate(100 0) rotate(90)">${body}</g></svg>`;
}

function g8ShipVertical(ship) {
  return !!(ship.cells && ship.cells.length > 1 && ship.cells[0][1] === ship.cells[1][1]);
}

// 一塊板：每格都有明確位置，船畫喺格仔下面一層，打中／射空標記喺上面。
function g8BoardHtml(game, board, opts = {}) {
  const n = game.size;
  const off = opts.small ? 0 : 1;
  const state = {};
  for (const [r, c, res, air] of board.shots || []) state[r + "," + c] = { res, air: !!air };
  const shipAt = {};
  for (const s of board.ships || []) for (const [r, c] of s.cells || []) shipAt[r + "," + c] = s;
  const pingAt = {};
  for (const p of opts.pings || []) (pingAt[p.r + "," + p.c] ||= []).push(p.id);
  const radarCenter = {};
  const radarArea = new Set();
  for (const x of opts.radar || []) {
    if (x.board !== board.id) continue;
    radarCenter[x.r + "," + x.c] = x.count;
    for (let r = x.r - 1; r <= x.r + 1; r++) for (let c = x.c - 1; c <= x.c + 1; c++) radarArea.add(r + "," + c);
  }
  const preview = new Set(opts.preview || []);
  const items = [];
  const at = (r, c, rs = 1, cs = 1) => `grid-row:${r + 1 + off}/span ${rs};grid-column:${c + 1 + off}/span ${cs}`;
  if (!opts.small) {
    items.push(`<span class="g8-lab" style="grid-row:1;grid-column:1"></span>`);
    for (let c = 0; c < n; c++) items.push(`<span class="g8-lab" style="grid-row:1;grid-column:${c + 2}">${G8_LETTERS[c]}</span>`);
    for (let r = 0; r < n; r++) items.push(`<span class="g8-lab" style="grid-row:${r + 2};grid-column:1">${r + 1}</span>`);
  }
  // 海面底層
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) items.push(`<span class="g8-sea" style="${at(r, c)}"></span>`);
  // 船
  for (const s of board.ships || []) {
    if (!s.cells?.length) continue;
    const v = g8ShipVertical(s);
    const [r0, c0] = s.cells[0];
    const cls = ["g8-shipart"];
    if (s.sunk) cls.push("sunk");
    if (opts.mineOwner && s.owner && s.owner !== opts.mineOwner) cls.push("mate");
    if (opts.selShip && s.id === opts.selShip) cls.push("sel");
    const drag = opts.drag && s.owner === S.playerId;
    items.push(`<span class="${cls.join(" ")} ${drag ? "drag" : ""}" style="${at(r0, c0, v ? s.len : 1, v ? 1 : s.len)}" ${drag ? `data-ship="${s.id}" data-len="${s.len}" data-name="${esc(s.name)}" data-v="${v ? 1 : 0}"` : ""}>${g8ShipArt(s.name, s.len, v)}</span>`);
  }
  // 格仔（標記層）
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      const k = r + "," + c;
      const st = state[k];
      const ship = shipAt[k];
      const cls = ["g8-c"];
      let inner = "";
      if (st?.res === "hit") {
        cls.push(ship?.sunk ? "sunk" : "hit");
        inner = g8Icon("x", opts.small ? 10 : 16, 'stroke-width="4"');
      } else if (st?.res === "miss") {
        cls.push("miss");
        inner = '<i class="g8-dot"></i>';
      }
      if (ship) cls.push("onship");
      if (st?.air) cls.push("air");
      if (radarArea.has(k)) cls.push("radar");
      if (preview.has(k)) cls.push("preview");
      if (opts.aim && opts.aim.r === r && opts.aim.c === c) {
        cls.push("aim");
        inner = g8Icon("aim", opts.small ? 12 : 20);
      } else if (opts.aimRow !== undefined && opts.aimRow === r) {
        cls.push("aimrow");
      }
      if (pingAt[k] && !st) {
        cls.push("ping");
        if (!inner) inner = `<b class="g8-ping-n">${esc([...g8Nick(pingAt[k][0])][0] || "?")}</b>`;
      }
      if (radarCenter[k] !== undefined) inner += `<b class="g8-radar-n">${radarCenter[k]}</b>`;
      const label = `${g8Cell(r, c)}${st ? " " + g8T().res[st.res] : ""}`;
      const pos = `style="${at(r, c)}" data-r="${r}" data-c="${c}"`;
      if (opts.click) {
        items.push(`<button type="button" class="${cls.join(" ")}" ${pos} aria-label="${esc(label)}" onclick="g8CellClick('${board.id}',${r},${c})">${inner}</button>`);
      } else {
        items.push(`<span class="${cls.join(" ")}" ${pos}>${inner}</span>`);
      }
    }
  }
  // 揀咗嘅船：旋轉掣跟住船尾
  if (opts.rotateShip) {
    const s = (board.ships || []).find((x) => x.id === opts.rotateShip && x.cells?.length);
    if (s) {
      const [r1, c1] = s.cells[s.cells.length - 1];
      items.push(`<span class="g8-rot-slot" style="${at(r1, c1)}"><button type="button" class="g8-rot" aria-label="${esc(g8T().rotate)}" onclick="g8RotateShip('${s.id}')">${g8Icon("rotate", 16)}</button></span>`);
    }
  }
  // 開咗嘅防護罩：自己板上有淡淡泡泡框
  if (opts.shieldShip) {
    const s = (board.ships || []).find((x) => x.id === opts.shieldShip && x.cells?.length);
    if (s) {
      const v = g8ShipVertical(s);
      const [r0, c0] = s.cells[0];
      items.push(`<span class="g8-bubble" style="${at(r0, c0, v ? s.len : 1, v ? 1 : s.len)}"></span>`);
    }
  }
  // 特效（只播一次）
  for (const fx of opts.fx || []) {
    if (fx.kind === "radar") {
      const r0 = Math.max(0, fx.r - 1), c0 = Math.max(0, fx.c - 1);
      const r1 = Math.min(n - 1, fx.r + 1), c1 = Math.min(n - 1, fx.c + 1);
      items.push(`<span class="g8-fx-radar" style="${at(r0, c0, r1 - r0 + 1, c1 - c0 + 1)}">${fx.count !== null && fx.count !== undefined ? `<b>${fx.count}</b>` : ""}</span>`);
    } else if (fx.kind === "wake") {
      items.push(`<span class="g8-fx-wake" style="${at(fx.r, 0, 1, fx.c + 1)};--dur:${fx.dur.toFixed(2)}s"><i>${g8CardIcon("torpedo", 18)}</i></span>`);
    } else if (fx.kind === "cell") {
      const kind = fx.res === "blocked" ? "block" : fx.res === "hit" ? "boom" : "splash";
      const sparks = kind === "boom" ? [0, 60, 120, 180, 240, 300].map((r) => `<i style="--r:${r}deg"></i>`).join("") : "";
      const dome = kind === "block" ? `<em class="dome"></em><em class="ball"></em>` : "";
      items.push(`<span class="g8-fx ${kind} ${fx.air ? "air" : ""}" style="${at(fx.r, fx.c)};--d:${fx.d.toFixed(2)}s">${sparks}${dome}</span>`);
    }
  }
  const cols = opts.small ? n : n + 1;
  const side = g8SideOf(game, board.id) || (game.mode === "team" ? board.id : "");
  return `<div class="g8-board ${opts.small ? "small" : ""} ${opts.drag ? "dragboard" : ""} ${side ? "side-" + side : ""}" data-board="${board.id}" style="grid-template-columns:repeat(${cols},minmax(0,1fr));grid-template-rows:repeat(${cols},auto)">${items.join("")}</div>`;
}

function g8SideOf(game, id) {
  if (game.mode === "team") return game.teams?.navy?.includes(id) ? "navy" : game.teams?.pirate?.includes(id) ? "pirate" : null;
  if (game.mode === "duel") return game.sides?.[id] || null;
  return null;
}

// 抽道具：老虎機，每件道具一格，撳「拉！」之後逐格停低；每格獨立隨機，可以抽到重複。
function g8DrawStatus(game) {
  const t = g8T();
  const spun = new Set(game.spun || []);
  const ids = game.mode === "team" ? [...(game.teams?.navy || []), ...(game.teams?.pirate || [])] : game.boards.map((b) => b.id);
  return ids.map((id) => {
    const team = game.mode === "team" ? (game.teams.navy.includes(id) ? "navy" : "pirate") : null;
    return `<span class="g8-mem ${spun.has(id) ? "shoot" : ""}">${team ? g8Badge(team, 18) + " " : ""}${esc(g8Nick(id))}${spun.has(id) ? " · " + esc(t.drawDone) : ""}</span>`;
  }).join("");
}

function g8ReelFace(card) {
  const t = g8T();
  if (!card) return `<span class="g8-reel-item q"><b>?</b></span>`;
  return `<span class="g8-reel-item ${card === "shield" ? "def" : ""}">${g8CardIcon(card, 30)}<small>${esc(t.cards[card])}</small></span>`;
}

function g8ItemCard(c, extra = "") {
  const t = g8T();
  return `<div class="g8-card ${c === "shield" ? "def" : ""}"><span class="g8-card-face ${c === "shield" ? "def" : ""}">${g8CardIcon(c, 22)}</span><span class="g8-card-text"><strong>${esc(t.cards[c])}</strong><small>${esc(t.cardDesc[c])}</small></span>${extra}</div>`;
}

function g8TeamPoolHtml(game) {
  const t = g8T();
  const pool = game.teamPool || [];
  if (!pool.length) return "";
  return `<div class="g8-section"><div class="eyebrow">${esc(t.teamDrawn)}</div><div class="g8-pool">${pool.map((x) => `
    <span class="g8-poolitem ${x.card ? (x.card === "shield" ? "def" : "") : "q"}">${x.card ? g8CardIcon(x.card, 18) : "<b>?</b>"}<span>${esc(x.card ? t.cards[x.card] : t.notYet)}<small>${esc(g8Nick(x.by))}</small></span></span>`).join("")}</div></div>`;
}

function renderGame8Draw(game) {
  const t = g8T();
  const me = game.myKey;
  const n = game.drawEach || 2;
  const team = game.mode === "team";
  const mine = team ? (game.teamPool || []).filter((x) => x.by === S.playerId).map((x) => x.card) : game.cards || [];
  const spun = !!(game.iSpun && mine.length && mine.every(Boolean));
  const animKey = `${S.room?.code}:${game.round}`;
  const animate = spun && S.g8SpinAnim !== animKey;
  // 轉緊：只更新其他人狀態，唔好打斷動畫
  if (!animate && Date.now() < (S.g8SpinUntil || 0) && $("#gamePanel .g8-slot")) {
    const st = $("#g8DrawStatus");
    if (st) st.innerHTML = g8DrawStatus(game);
    const pl = $("#g8PoolBox");
    if (pl) pl.innerHTML = g8TeamPoolHtml(game);
    return;
  }
  const pool = ["radar", "cross", "torpedo", "shield"];
  const reels = Array.from({ length: n }, (_, i) => {
    let strip;
    if (animate) strip = [...Array.from({ length: 14 + i * 4 }, () => pool[Math.floor(Math.random() * 4)]), mine[i]];
    else strip = [spun ? mine[i] : null];
    return `<div class="g8-reel ${spun ? "done" : ""}"><div class="g8-reel-strip" data-steps="${strip.length - 1}" style="--i:${i}">${strip.map(g8ReelFace).join("")}</div></div>`;
  }).join("");
  const doneNote = team ? t.drawTeamGot : t.drawGot;
  const result = spun && !team ? `<div class="g8-drawn ${animate ? "wait" : ""}">${mine.map((c) => g8ItemCard(c)).join("")}</div>` : "";
  $("#gamePanel").innerHTML = `
    <div class="g8-root g8-drawroot">
      ${g8Head(game, `${t.roundLabel(game.round, game.totalRounds)} · ${t.modes[game.mode]}`, t.drawTitle)}
      <p class="g8-note" id="g8DrawNote">${esc(animate ? t.drawSpinning : spun ? doneNote : team ? t.drawTeamHint(n, game.handSize || 3) : t.drawHint(n))}</p>
      <div class="g8-slot ${spun ? "" : "idle"}">
        <div class="g8-slot-top"><span></span><span></span><span></span></div>
        <div class="g8-reels" style="--n:${n}">${reels}</div>
      </div>
      ${me && !game.iSpun ? `<button type="button" class="btn btn-yellow g8-main-btn g8-pull" onclick="g8Spin()">${esc(t.pull)}</button><p class="g8-note center">${esc(t.drawAuto)}</p>` : ""}
      ${result}
      ${team ? `<div id="g8PoolBox">${g8TeamPoolHtml(game)}</div>` : ""}
      <div class="g8-section"><div class="eyebrow">${esc(t.drawWho)}</div><div id="g8DrawStatus" class="g8-mems">${g8DrawStatus(game)}</div></div>
    </div>
  `;
  startTimer($("#time"), game.endsAt);
  if (animate) {
    S.g8SpinAnim = animKey;
    const longest = 1.5 + 0.55 * (n - 1);
    S.g8SpinUntil = Date.now() + longest * 1000 + 250;
    requestAnimationFrame(() => requestAnimationFrame(() => {
      document.querySelectorAll("#gamePanel .g8-reel-strip").forEach((el) => {
        el.classList.add("go");
        el.style.transform = `translateY(calc(-${Number(el.dataset.steps)} * var(--reel-h)))`;
      });
    }));
    setTimeout(() => {
      $("#gamePanel .g8-drawn")?.classList.remove("wait");
      $("#gamePanel .g8-slot")?.classList.add("win");
      const note = $("#g8DrawNote");
      if (note) note.textContent = doneNote;
    }, longest * 1000);
  }
}

// 分隊投票：每人揀 3 件，最多票嘅 3 件帶落場
function renderGame8Ballot(game) {
  const t = g8T();
  const me = game.myKey;
  const pool = game.teamPool || [];
  const votes = game.teamVotes || {};
  const mine = votes[S.playerId] || [];
  const done = (game.voteDone || []).includes(S.playerId);
  const chosen = game.chosen;
  const count = pool.map((x) => Object.values(votes).filter((v) => v.includes(x.i)).length);
  const mates = game.teams?.[me] || [];
  const items = pool.map((x) => {
    const on = mine.includes(x.i);
    const win = chosen && chosen.includes(x.i);
    const cls = chosen ? (win ? "win" : "lose") : on ? "on" : "";
    const dots = mates.map((id) => `<i class="${(votes[id] || []).includes(x.i) ? "on" : ""}"></i>`).join("");
    const clickable = me && !done && !chosen;
    return `<button type="button" class="g8-vote ${cls} ${x.card === "shield" ? "def" : ""}" ${clickable ? `onclick="g8VoteToggle(${x.i})"` : "disabled"}>
      <span class="g8-card-face ${x.card === "shield" ? "def" : ""}">${g8CardIcon(x.card, 22)}</span>
      <span class="g8-card-text"><strong>${esc(t.cards[x.card])}</strong><small>${esc(t.drawnBy(g8Nick(x.by)))}</small></span>
      <span class="g8-vote-side">${win ? `<b class="g8-win-tag">${esc(t.voteIn)}</b>` : ""}<span class="g8-dots">${dots}</span><small>${count[x.i]} ${esc(t.votesUnit)}</small></span>
    </button>`;
  }).join("");
  const status = mates.map((id) => `<span class="g8-mem ${(game.voteDone || []).includes(id) ? "shoot" : ""}">${esc(g8Nick(id))}${(game.voteDone || []).includes(id) ? " · ✓" : ""}</span>`).join("");
  const action = chosen ? `<div class="g8-items"><span class="eyebrow">${esc(t.teamItems)}</span><div>${(game.cards || []).map((c) => `<span class="g8-item ${c === "shield" ? "def" : ""}">${g8CardIcon(c, 16)}${esc(t.cards[c])}</span>`).join("")}</div></div>`
    : done ? `<p class="g8-note center g8-done">${esc(t.voteWait)}</p>`
    : me ? `<button type="button" class="btn btn-yellow g8-main-btn" ${mine.length === 3 ? "" : "disabled"} onclick="g8VoteDone()">${esc(t.voteConfirm(mine.length))}</button>` : "";
  $("#gamePanel").innerHTML = `
    <div class="g8-root">
      ${g8Head(game, `${t.roundLabel(game.round, game.totalRounds)} · ${t.modes.team}`, chosen ? t.voteResult : t.voteTitle)}
      <p class="g8-note">${esc(chosen ? t.voteResultHint : t.voteHint)}</p>
      <div class="g8-votes">${items}</div>
      ${action}
      <div class="g8-section"><div class="eyebrow">${esc(t.voteWho)}</div><div class="g8-mems">${status}</div></div>
    </div>
  `;
  startTimer($("#time"), game.endsAt);
}

window.g8VoteToggle = (i) => {
  const game = S.room?.gameState;
  if (!game) return;
  const mine = [...(game.teamVotes?.[S.playerId] || [])];
  const at = mine.indexOf(i);
  if (at >= 0) mine.splice(at, 1);
  else if (mine.length < 3) mine.push(i);
  else return flash(g8T().voteMax);
  send({ type: "g8:vote", picks: mine });
};
window.g8VoteDone = () => {
  const game = S.room?.gameState;
  send({ type: "g8:vote", picks: game?.teamVotes?.[S.playerId] || [], done: true });
};

window.g8Spin = () => send({ type: "g8:spin" });

function renderGame8Placing(game) {
  const t = g8T();
  const myBoard = game.boards.find((b) => b.id === game.myKey);
  if (!myBoard) {
    $("#gamePanel").innerHTML = `<div class="g8-root">${g8Head(game, t.roundLabel(game.round, game.totalRounds), t.placeTitle)}</div>`;
    startTimer($("#time"), game.endsAt);
    return;
  }
  const mine = (myBoard.myShips || []).filter((s) => s.owner === S.playerId);
  if (S.g8Sel && !mine.some((s) => s.id === S.g8Sel)) S.g8Sel = null;
  const placedSel = S.g8Sel && myBoard.ships.some((s) => s.id === S.g8Sel && s.cells?.length);
  const eyebrow = `${t.roundLabel(game.round, game.totalRounds)} · ${t.modes[game.mode]}`;
  const tray = (myBoard.myShips || []).map((s) => {
    const isMine = s.owner === S.playerId;
    const status = !isMine ? t.teammateShip(g8Nick(s.owner)) : s.placed ? "✓" : t.dragMe;
    return `<div class="g8-tship ${s.placed ? "placed" : ""} ${isMine ? "" : "mate"} ${isMine && !game.myReady ? "drag" : ""}"
      ${isMine && !game.myReady ? `data-ship="${s.id}" data-len="${s.len}" data-name="${esc(s.name)}" data-v="0"` : ""}>
      <span class="g8-tship-art" style="--len:${s.len}">${g8ShipArt(s.name, s.len, false)}</span>
      <span class="g8-tship-meta"><b>${esc(s.name)}</b><small>${esc(status)}</small></span>
    </div>`;
  }).join("");

  $("#gamePanel").innerHTML = `
    <div class="g8-root g8-placing">
      ${g8Head(game, eyebrow, game.mode === "team" ? t.placeTeamTitle : t.placeTitle)}
      <p class="g8-note">${esc(t.placeHint)}</p>
      ${g8BoardHtml(game, myBoard, {
        drag: !game.myReady,
        selShip: S.g8Sel,
        rotateShip: !game.myReady && placedSel ? S.g8Sel : null,
        mineOwner: game.mode === "team" ? S.playerId : null
      })}
      <div class="g8-tray2">${tray}</div>
      ${(game.cards || []).length ? `<div class="g8-items"><span class="eyebrow">${esc(game.mode === "team" ? t.teamItems : t.myItems)}</span><div>${game.cards.map((c) => `<span class="g8-item ${c === "shield" ? "def" : ""}">${g8CardIcon(c, 16)}${esc(t.cards[c])}</span>`).join("")}</div></div>` : ""}
      <div class="g8-tools">
        <button type="button" class="g8-tool" onclick="g8Random()" ${game.myReady ? "disabled" : ""}>${g8Icon("shuffle", 18)}${esc(t.random)}</button>
      </div>
      <div class="g8-bottom">
        <p class="g8-note center">${esc(t.readyCount(game.readyCount, game.readyTotal))}</p>
        <button type="button" class="btn ${game.myReady ? "btn-outline" : "btn-yellow"} g8-main-btn" onclick="g8Ready(${game.myReady ? "false" : "true"})">${esc(game.myReady ? t.unready : t.ready)}</button>
      </div>
    </div>
  `;
  startTimer($("#time"), game.endsAt);
}

window.g8RotateShip = (id) => {
  const game = S.room?.gameState;
  const board = game?.boards.find((b) => b.id === game.myKey);
  const ship = board?.ships.find((s) => s.id === id && s.cells?.length);
  if (!ship) return;
  const n = game.size;
  const toVertical = !g8ShipVertical(ship);
  const occ = new Set();
  for (const s of board.ships) if (s.id !== id) for (const [r, c] of s.cells || []) occ.add(r + "," + c);
  const fits = (r, c) => {
    for (let i = 0; i < ship.len; i++) {
      const rr = toVertical ? r + i : r, cc = toVertical ? c : c + i;
      if (rr < 0 || cc < 0 || rr >= n || cc >= n || occ.has(rr + "," + cc)) return false;
    }
    return true;
  };
  // 原位轉唔到（出界或者撞船）：搵最近一個轉得到嘅位
  const [r0, c0] = ship.cells[0];
  let best = null;
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) {
    if (!fits(r, c)) continue;
    const d = Math.abs(r - r0) + Math.abs(c - c0);
    if (!best || d < best.d) best = { r, c, d };
  }
  if (!best) return flash(g8T().cantPlace);
  send({ type: "g8:place", shipId: id, r: best.r, c: best.c, horiz: !toVertical });
};

/* 拖船：滑鼠同手指都用 pointer events；拖緊嘅時候唔重畫，放手先重畫。 */
(() => {
  let drag = null;

  // 用格仔位置計返手指喺邊一格（格仔本身唔接收 pointer，等底下嘅船拖得郁）。
  function cellAt(x, y) {
    const board = document.querySelector(".g8-board.dragboard");
    const q = (r, c) => board?.querySelector(`.g8-c[data-r="${r}"][data-c="${c}"]`)?.getBoundingClientRect();
    const a = q(0, 0), b = q(0, 1), d = q(1, 0);
    if (!a || !b || !d) return null;
    const n = S.room?.gameState?.size || 8;
    const c = Math.floor((x - a.left) / (b.left - a.left));
    const r = Math.floor((y - a.top) / (d.top - a.top));
    if (r < 0 || c < 0 || r >= n || c >= n) return null;
    return { r, c };
  }

  function clearPreview() {
    document.querySelectorAll(".g8-board.dragboard .g8-c.drop-ok, .g8-board.dragboard .g8-c.drop-bad")
      .forEach((el) => el.classList.remove("drop-ok", "drop-bad"));
  }

  function previewAt(anchor) {
    clearPreview();
    if (!anchor) return null;
    const game = S.room?.gameState;
    const n = game?.size || 8;
    const board = game?.boards.find((b) => b.id === game.myKey);
    const occ = new Set();
    for (const s of board?.ships || []) {
      if (s.id === drag.id || !s.cells) continue;
      for (const [r, c] of s.cells) occ.add(r + "," + c);
    }
    const cells = [];
    let ok = true;
    for (let i = 0; i < drag.len; i++) {
      const r = drag.v ? anchor.r + i : anchor.r;
      const c = drag.v ? anchor.c : anchor.c + i;
      if (r >= n || c >= n || occ.has(r + "," + c)) ok = false;
      cells.push([r, c]);
    }
    for (const [r, c] of cells) {
      const el = document.querySelector(`.g8-board.dragboard .g8-c[data-r="${r}"][data-c="${c}"]`);
      el?.classList.add(ok ? "drop-ok" : "drop-bad");
    }
    return ok ? anchor : null;
  }

  document.addEventListener("pointerdown", (event) => {
    const src = event.target.closest?.("#gamePanel [data-ship].drag");
    if (!src || event.button > 0) return;
    const boardCell = document.querySelector(".g8-board.dragboard .g8-c");
    if (!boardCell) return;
    event.preventDefault();
    const cellSize = boardCell.getBoundingClientRect().width;
    const len = Number(src.dataset.len);
    const v = src.dataset.v === "1";
    const rect = src.getBoundingClientRect();
    const onBoard = src.classList.contains("g8-shipart");
    // 由托盤拖出嚟：船頭跟住手指；由棋盤拖：保持撳落去嗰格位置。
    let grab = Math.floor(onBoard ? (v ? (event.clientY - rect.top) : (event.clientX - rect.left)) / cellSize : 0);
    grab = Math.max(0, Math.min(len - 1, grab));
    const ghost = document.createElement("div");
    ghost.className = "g8-ghost";
    ghost.style.width = `${(v ? 1 : len) * cellSize}px`;
    ghost.style.height = `${(v ? len : 1) * cellSize}px`;
    ghost.innerHTML = g8ShipArt(src.dataset.name, len, v);
    document.body.appendChild(ghost);
    drag = { id: src.dataset.ship, len, v, grab, cellSize, ghost, onBoard, startX: event.clientX, startY: event.clientY, moved: false, anchor: null };
    S.g8Dragging = true;
    S.g8Sel = drag.id;
    document.documentElement.classList.add("g8-noscroll");
    move(event);
  });

  function move(event) {
    if (!drag) return;
    // 手指撳落去通常會郁少少：郁超過 14px 先當係拖，唔係就當撳一下（揀船、出旋轉掣）
    if (Math.abs(event.clientX - drag.startX) + Math.abs(event.clientY - drag.startY) > 14) drag.moved = true;
    const half = drag.cellSize / 2;
    const left = event.clientX - (drag.v ? half : drag.grab * drag.cellSize + half);
    const top = event.clientY - (drag.v ? drag.grab * drag.cellSize + half : half);
    drag.ghost.style.transform = `translate(${left}px, ${top}px)`;
    drag.ghost.style.visibility = drag.moved ? "visible" : "hidden";
    drag.anchor = drag.moved ? previewAt(cellAt(left + half, top + half)) : null;
    drag.overBoard = !!cellAt(event.clientX, event.clientY);
  }

  document.addEventListener("pointermove", (event) => { if (drag) { event.preventDefault(); move(event); } }, { passive: false });

  function end() {
    if (!drag) return;
    const d = drag;
    drag = null;
    d.ghost.remove();
    document.documentElement.classList.remove("g8-noscroll");
    clearPreview();
    S.g8Dragging = false;
    if (!d.moved) {
      // 只係撳一下：揀呢隻船（棋盤上會出旋轉掣）
      S.g8Sel = d.id;
    } else if (d.anchor) {
      send({ type: "g8:place", shipId: d.id, r: d.anchor.r, c: d.anchor.c, horiz: !d.v });
    } else if (d.onBoard && !d.overBoard) {
      send({ type: "g8:place", shipId: d.id, r: null });
    } else if (d.moved) {
      flash(g8T().cantPlace);
    }
    if (S.room?.gameState) renderGame8(S.room.gameState);
  }

  // 手機：拖船時唔俾成頁跟住捲
  document.addEventListener("touchmove", (event) => { if (drag) event.preventDefault(); }, { passive: false });
  document.addEventListener("pointerup", end);
  document.addEventListener("pointercancel", end);
})();

function g8DefaultView(game) {
  const me = game.myKey;
  if (game.mode === "brawl") {
    const opps = game.order.filter((k) => k !== me);
    const alive = opps.filter((k) => !game.boards.find((b) => b.id === k)?.dead);
    if (!opps.includes(S.g8Target) || (game.cur === me && !alive.includes(S.g8Target))) {
      S.g8Target = alive[0] || opps[0] || null;
    }
    return S.g8Target;
  }
  const enemy = game.order.find((k) => k !== me) || game.order[0];
  if (S.g8ViewSeq !== game.turnSeq) {
    S.g8ViewSeq = game.turnSeq;
    S.g8ShowOwn = !!me && game.cur !== me;
  }
  // 啱啱開完炮：留喺目標塊板睇清楚結果
  if (S.g8Hold && Date.now() < S.g8Hold.until && game.boards.some((b) => b.id === S.g8Hold.board)) return S.g8Hold.board;
  return S.g8ShowOwn && me ? me : enemy;
}

function g8ResetAim(game) {
  if (S.g8AimSeq !== game.turnSeq) {
    S.g8AimSeq = game.turnSeq;
    S.g8Aim = null;
    S.g8Card = null;
    S.g8ShieldPick = false;
  }
}

function g8Preview(aim) {
  const preview = [];
  let aimRow;
  if (aim && S.g8Card === "cross") for (const [r, c] of [[aim.r - 1, aim.c], [aim.r + 1, aim.c], [aim.r, aim.c - 1], [aim.r, aim.c + 1]]) preview.push(r + "," + c);
  if (aim && S.g8Card === "radar") for (let r = aim.r - 1; r <= aim.r + 1; r++) for (let c = aim.c - 1; c <= aim.c + 1; c++) preview.push(r + "," + c);
  if (aim && S.g8Card === "torpedo") aimRow = aim.r;
  return { preview, aimRow };
}

function g8HotBanner(game) {
  const t = g8T();
  return game.hot ? `<div class="g8-hotbar">${g8Icon("fire", 20, 'class="g8-flick"')}<span>${esc(t.hotBanner)}</span></div>` : "";
}

function g8InfoRow(game, extra = "") {
  const t = g8T();
  const me = game.myKey;
  const cycle = !game.hot && game.hotAt ? t.cycleHint(game.cycle, game.hotAt) : t.cycleNow(game.cycle);
  const score = me && game.scores?.[me] ? `<span class="g8-pts">${esc(t.myScore(game.scores[me].total))}</span>` : "";
  return `<div class="g8-mems">${extra}<span class="g8-cycle">${esc(cycle)}</span>${score}</div>`;
}

// 道具欄：攻擊道具撳「使用」再揀格；防護罩揀一隻船即刻生效（唔使犧牲開炮）。
function g8CardBar(game, usable) {
  const t = g8T();
  const cards = game.cards || [];
  const label = game.mode === "team" ? t.teamCards : t.yourCard;
  const myBoard = game.boards.find((b) => b.id === game.myKey);
  let shieldLine = "";
  if (game.myShield) {
    const s = myBoard?.ships.find((x) => x.id === game.myShield);
    const note = game.style === "sync" ? t.shieldSync : game.mode === "team" ? t.shieldTeam : t.shieldSeq;
    shieldLine = `<div class="g8-shield-on"><span class="g8-card-face def">${g8CardIcon("shield", 20)}</span><span><b>${esc(t.shieldOn(s?.name || ""))}</b><small>${esc(note)}</small></span></div>`;
  }
  if (!cards.length) {
    return `<div class="g8-cards"><div class="eyebrow g8-cards-lbl">${esc(label)}</div>${shieldLine || `<div class="g8-card empty">${esc(t.noCard)}</div>`}</div>`;
  }
  const rows = cards.map((c) => {
    const isShield = c === "shield";
    const on = isShield ? !!S.g8ShieldPick : S.g8Card === c;
    const btn = usable
      ? `<button type="button" onclick="${isShield ? "g8ToggleShield()" : `g8UseCard('${c}')`}">${esc(on ? t.cancel : t.use)}</button>`
      : "";
    let pick = "";
    if (isShield && on && usable) {
      const ships = (myBoard?.ships || []).filter((s) => s.cells?.length && !s.sunk);
      pick = `<div class="g8-shield-pick"><small>${esc(t.shieldPick)}</small><div>${ships.map((s) => `<button type="button" onclick="g8Shield('${s.id}')">${esc(s.name)}</button>`).join("")}</div></div>`;
    }
    return `<div class="g8-card ${isShield ? "def" : ""} ${on ? "on" : ""}">
      <span class="g8-card-face ${isShield ? "def" : ""}">${g8CardIcon(c, 22)}</span>
      <span class="g8-card-text"><strong>${esc(t.cards[c])}</strong><small>${esc(isShield ? `${t.cardDesc[c]} · ${t.shieldFree}` : t.cardDesc[c])}</small></span>
      ${btn}${pick}
    </div>`;
  }).join("");
  return `<div class="g8-cards"><div class="eyebrow g8-cards-lbl">${esc(label)}</div>${shieldLine}<div class="g8-cards-row ${cards.length > 1 ? "multi" : ""}">${rows}</div></div>`;
}

function g8MiniOwn(game) {
  const t = g8T();
  const myBoard = game.boards.find((b) => b.id === game.myKey);
  if (!myBoard) return "";
  return `<div class="g8-mini">${g8BoardHtml(game, myBoard, { small: true, shieldShip: game.myShield, fx: g8FxFor(myBoard.id) })}<div><div class="eyebrow">${esc(t.myFleet)}</div><strong>${esc(myBoard.dead ? t.out : t.shipsLeft(myBoard.shipsLeft, myBoard.shipsTotal))}</strong></div></div>`;
}

function g8FireLabel(aim, sync) {
  const t = g8T();
  if (!aim) return S.g8Card === "torpedo" ? t.pickRow : t.pickCell;
  const cell = S.g8Card === "torpedo" ? `${aim.r + 1}` : g8Cell(aim.r, aim.c);
  if (sync) return S.g8Card ? t.confirmCard(t.cards[S.g8Card], cell) : t.confirmFire(cell);
  return S.g8Card ? t.fireCard(t.cards[S.g8Card], cell) : t.fire(cell);
}

function renderGame8Turn(game) {
  const t = g8T();
  const me = game.myKey;
  const isShooter = game.shooter === S.playerId;
  const myTurn = !!me && game.cur === me;
  g8ResetAim(game);
  const viewId = g8DefaultView(game);
  const board = game.boards.find((b) => b.id === viewId);
  const myBoard = game.boards.find((b) => b.id === me);
  const viewingEnemy = viewId !== me;
  const meOut = game.mode === "brawl" && myBoard?.dead;
  // 成個介面跟住睇緊嗰塊板嘅陣營：去到敵方海域就變敵方顏色
  if (game.mode !== "brawl") {
    const shell = $("#gameShell");
    const viewSide = game.mode === "team" ? viewId : g8SideOf(game, viewId);
    if (shell && viewSide) shell.dataset.g8team = viewSide;
  }
  const holding = S.g8Hold && Date.now() < S.g8Hold.until && viewId === S.g8Hold.board;
  // 1v1／分隊：成個介面跟住而家睇緊嘅棋盤變色（睇對手＝對手顏色，睇自己＝自己顏色）
  if (game.mode !== "brawl") {
    const viewSide = game.mode === "team" ? viewId : g8SideOf(game, viewId);
    const shell = $("#gameShell");
    if (shell && viewSide) shell.dataset.g8team = viewSide;
  }

  let title;
  if (isShooter) title = game.mode === "team" ? t.yourShooter : t.yourTurn;
  else if (game.mode === "team" && myTurn) title = t.shooterIs(g8Nick(game.shooter));
  else if (game.mode === "team") title = t.enemyFiring(t.teams[game.cur]);
  else title = t.thinking(g8Nick(game.shooter));
  if (isShooter && game.mode === "brawl") title = t.whoTarget;

  let eyebrow = `${t.roundLabel(game.round, game.totalRounds)} · ${t.modes[game.mode]}${game.mode === "brawl" ? " · " + t.styles.seq : ""}`;
  if (meOut) eyebrow += ` · ${t.out}`;

  const teamChips = game.mode === "team" && me
    ? (game.teams?.[me] || []).map((id) => `<span class="g8-mem ${myTurn && id === game.shooter ? "shoot" : ""}">${esc(g8Nick(id))}${myTurn && id === game.shooter ? " · " + esc(t.shooterTag) : ""}</span>`).join("")
    : "";

  const tabs = game.mode === "brawl"
    ? `<div class="g8-tabs">${game.order.filter((k) => k !== me).map((k) => {
        const b = game.boards.find((x) => x.id === k);
        return `<button type="button" class="g8-tab ${k === viewId ? "on" : ""}" ${b.dead ? "disabled" : ""} onclick="g8PickTarget('${k}')">${esc(g8Nick(k))}<small>${esc(b.dead ? t.out : t.shipsLeft(b.shipsLeft, b.shipsTotal))}</small></button>`;
      }).join("")}</div>`
    : "";

  const canAim = isShooter && viewingEnemy && !board.dead && !holding;
  const canPing = game.mode === "team" && myTurn && !isShooter && viewingEnemy;
  const aim = canAim ? S.g8Aim && S.g8Aim.board === viewId ? S.g8Aim : null : null;
  const { preview, aimRow } = g8Preview(aim);

  const sideBadge = (id) => (game.mode === "duel" && g8SideOf(game, id) ? g8Badge(g8SideOf(game, id), 24) : "");
  const boardTitle = viewingEnemy
    ? (game.mode === "team" ? `${g8Badge(viewId, 24)}<span>${esc(t.waters(t.teams[viewId]))}</span>` : `${sideBadge(viewId)}<span>${esc(t.waters(g8Nick(viewId)))}</span>`)
    : (game.mode === "team" ? `${g8Badge(me, 24)}<span>${esc(t.teamWaters(t.teams[me]))}</span>` : `${sideBadge(me)}<span>${esc(t.yourWaters)}</span>`);

  const toggle = game.mode !== "brawl" && me
    ? `<button type="button" class="g8-link" onclick="g8ToggleView()">${esc(viewingEnemy ? t.viewOwn : t.viewEnemy)}</button>`
    : "";

  const pings = game.pings || [];
  const pingLine = game.mode === "team" && myTurn
    ? `<div class="g8-pingline"><span class="g8-pingkey"></span>${esc(t.pingLegend)}${pings.length ? " · " + pings.map((p) => t.pinged(g8Nick(p.id), g8Cell(p.r, p.c))).map(esc).join(" · ") : ""}</div>`
    : "";

  const cardBar = me && !meOut ? g8CardBar(game, isShooter) : "";
  const fireBtn = isShooter && viewingEnemy && !board.dead
    ? `<button type="button" class="btn btn-yellow g8-main-btn" ${aim ? "" : "disabled"} onclick="g8Fire()">${esc(g8FireLabel(aim, false))}</button>`
    : "";

  $("#gamePanel").innerHTML = `
    <div class="g8-root">
      ${g8HotBanner(game)}
      ${g8Head(game, eyebrow, title)}
      ${g8InfoRow(game, teamChips)}
      ${g8LastHtml(game)}
      ${tabs}
      ${canPing ? `<p class="g8-note g8-hint">${esc(t.pingHint)}</p>` : ""}
      <div class="g8-board-head">${boardTitle}${toggle}</div>
      ${g8BoardHtml(game, board, {
        click: canAim || canPing,
        aim, aimRow, preview,
        pings: viewingEnemy ? pings : [],
        radar: game.radar || [],
        shieldShip: viewId === me ? game.myShield : null,
        fx: g8FxFor(viewId)
      })}
      ${pingLine}
      ${g8ShipStrip(board, game)}
      ${canAim && S.g8Card ? `<p class="g8-note g8-hint">${esc(t.cards[S.g8Card])}：${esc(t.cardDesc[S.g8Card])}</p>` : ""}
      ${fireBtn}
      ${game.mode === "brawl" ? g8MiniOwn(game) : ""}
      ${cardBar}
    </div>
  `;
  startTimer($("#time"), game.endsAt);
}

function g8PickDots(game) {
  const done = game.pickDone || 0, total = game.pickTotal || 0;
  return `<div class="g8-pickstat"><span>${esc(g8T().pickCount(done, total))}</span><span class="g8-dots">${Array.from({ length: total }, (_, i) => `<i class="${i < done ? "on" : ""}"></i>`).join("")}</span></div>`;
}

// 大亂鬥同步制：揀格畫面
function renderGame8Pick(game) {
  const t = g8T();
  const me = game.myKey;
  g8ResetAim(game);
  const myBoard = me && game.boards.find((b) => b.id === me);
  const playing = !!(myBoard && !myBoard.dead && game.myTarget);
  const eyebrow = `${t.roundLabel(game.round, game.totalRounds)} · ${t.modes.brawl} · ${t.styles.sync}`;

  if (!playing) {
    const viewId = g8DefaultView(game);
    const board = game.boards.find((b) => b.id === viewId);
    const tabs = `<div class="g8-tabs">${game.order.filter((k) => k !== me).map((k) => {
      const b = game.boards.find((x) => x.id === k);
      return `<button type="button" class="g8-tab ${k === viewId ? "on" : ""}" onclick="g8PickTarget('${k}')">${esc(g8Nick(k))}<small>${esc(b.dead ? t.out : t.shipsLeft(b.shipsLeft, b.shipsTotal))}</small></button>`;
    }).join("")}</div>`;
    $("#gamePanel").innerHTML = `
      <div class="g8-root">
        ${g8HotBanner(game)}
        ${g8Head(game, eyebrow + (me ? ` · ${t.out}` : ""), t.outWatch)}
        ${g8InfoRow(game)}
        ${g8PickDots(game)}
        ${tabs}
        ${board ? g8BoardHtml(game, board, { fx: g8FxFor(board.id) }) : ""}
        ${board ? g8ShipStrip(board, game) : ""}
      </div>`;
    startTimer($("#time"), game.endsAt);
    return;
  }

  const target = game.boards.find((b) => b.id === game.myTarget);
  const picked = game.myPick;
  const canAim = !picked;
  const aim = canAim ? (S.g8Aim && S.g8Aim.board === target.id ? S.g8Aim : null) : { r: picked.r, c: picked.c };
  if (picked) S.g8Card = picked.card || null;
  const { preview, aimRow } = g8Preview(aim);
  const nick = g8Nick(target.id);
  const targetCard = `
    <div class="g8-target">
      <span class="g8-av">${esc([...nick][0] || "?")}</span>
      <span><b>${esc(t.syncTarget(nick))}</b><small>${esc(t.shipsLeft(target.shipsLeft, target.shipsTotal))} · ${esc(t.syncSub)}</small></span>
    </div>`;
  const action = picked
    ? `<p class="g8-note center g8-done">${esc(t.myPickLine(picked.card ? `${t.cards[picked.card]} ${picked.card === "torpedo" ? picked.r + 1 : g8Cell(picked.r, picked.c)}` : g8Cell(picked.r, picked.c)))} · ${esc(t.syncWait)}</p>`
    : `<button type="button" class="btn btn-yellow g8-main-btn" ${aim ? "" : "disabled"} onclick="g8Fire()">${esc(g8FireLabel(aim, true))}</button>`;

  $("#gamePanel").innerHTML = `
    <div class="g8-root">
      ${g8HotBanner(game)}
      ${g8Head(game, eyebrow, picked ? t.picked2 : t.syncTitle)}
      ${g8InfoRow(game)}
      ${targetCard}
      ${g8BoardHtml(game, target, { click: canAim, aim, aimRow, preview, radar: game.radar || [], fx: g8FxFor(target.id) })}
      ${g8ShipStrip(target, game)}
      ${canAim && S.g8Card ? `<p class="g8-note g8-hint">${esc(t.cards[S.g8Card])}：${esc(t.cardDesc[S.g8Card])}</p>` : ""}
      ${g8PickDots(game)}
      ${action}
      ${g8MiniOwn(game)}
      ${g8CardBar(game, !picked)}
    </div>
  `;
  startTimer($("#time"), game.endsAt);
}

// 大亂鬥同步制：一齊揭曉
function renderGame8Reveal(game) {
  const t = g8T();
  const me = game.myKey;
  const evs = game.reveal || [];
  const mine = evs.find((e) => e.key === me);
  const target = mine && game.boards.find((b) => b.id === mine.target);
  const list = evs.map((e) => {
    const res = g8EvResult(e);
    const cls = e.cells?.some((x) => x.sunk) ? "sunk" : e.cells?.some((x) => x.res === "hit") ? "hit" : e.cells?.some((x) => x.res === "blocked") ? "block" : "";
    return `<div class="g8-rv ${e.key === me || e.target === me ? "me" : ""}"><span>${esc(t.pairLine(g8Nick(e.key), g8Nick(e.target)))}${e.card ? ` · ${esc(t.cards[e.card])}` : ""}${e.auto ? esc(t.auto) : ""}</span><b class="${cls}">${esc(res)}</b></div>`;
  }).join("");
  $("#gamePanel").innerHTML = `
    <div class="g8-root">
      ${g8HotBanner(game)}
      ${g8Head(game, `${t.roundLabel(game.round, game.totalRounds)} · ${t.modes.brawl} · ${t.styles.sync}`, t.revealTitle(game.cycle))}
      ${g8InfoRow(game)}
      ${target ? `<div class="g8-board-head"><span>${esc(t.waters(g8Nick(target.id)))}</span></div>${g8BoardHtml(game, target, { radar: game.radar || [], fx: g8FxFor(target.id) })}` : ""}
      <div class="g8-section"><div class="eyebrow">${esc(t.revealList)}</div><div class="g8-rvlist">${list}</div></div>
      ${g8AirHtml(game)}
      ${me ? g8MiniOwn(game) : ""}
    </div>
  `;
  startTimer($("#time"), game.endsAt);
}

function g8ScoreRows(game, opts = {}) {
  const t = g8T();
  const keys = Object.keys(game.scores || {});
  const rows = keys.map((k) => ({ k, ...game.scores[k], round: game.roundPts?.[k] || 0 }))
    .sort((a, b) => b.total - a.total);
  const top = rows[0]?.total || 0;
  const rankOf = (v) => 1 + rows.filter((x) => x.total > v).length;
  return `<div class="g8-rank">${rows.map((x) => `
    <div class="g8-rank-row ${x.total === top && top > 0 ? "first" : ""} ${x.k === game.myKey ? "me" : ""}">
      <span>${rankOf(x.total)}</span>
      <span class="g8-rank-name">${game.mode === "team" ? g8Badge(x.k, 22) + " " : ""}${esc(g8KeyName(game, x.k))}
        <small>${esc(opts.round ? `${t.thisRound} +${x.round}` : t.breakdown(x.hit, x.surv, x.surv * (game.survive || 200)))}</small></span>
      <b>${x.total}</b>
    </div>`).join("")}</div>`;
}

function renderGame8RoundOver(game) {
  const t = g8T();
  const w = game.roundWinners || [];
  const title = !w.length ? t.roundDraw
    : game.mode === "team" ? t.roundWinTeam(t.teams[w[0]])
    : t.roundWin(w.map((k) => g8Nick(k)).join("、"));
  const boards = game.boards.map((b) => `
    <div class="g8-reveal">
      <div class="g8-board-head">${game.mode === "team" ? g8Badge(b.id, 22) : game.mode === "duel" && g8SideOf(game, b.id) ? g8Badge(g8SideOf(game, b.id), 22) : ""}<span>${esc(g8KeyName(game, b.id))}${b.dead ? " · " + esc(t.out) : ""}</span></div>
      ${g8BoardHtml(game, b, { small: true, fx: g8FxFor(b.id) })}
    </div>`).join("");
  $("#gamePanel").innerHTML = `
    <div class="g8-root">
      <div class="g8-head">
        <div>
          <div class="eyebrow">${esc(t.roundLabel(game.round, game.totalRounds))}</div>
          <h2 class="g8-big">${esc(title)}</h2>
          ${w.length ? `<p class="g8-bonus">${esc(t.surviveBonus(game.survive || 200))}</p>` : ""}
        </div>
      </div>
      <div class="g8-reveals">${boards}</div>
      <div class="g8-section"><div class="eyebrow">${esc(t.ranking)}</div>${g8ScoreRows(game, { round: true })}</div>
      <div class="g8-next"><span>${esc(game.round >= game.totalRounds ? t.lastRound : t.nextRound(game.round + 1))}</span><strong id="g8Count"></strong></div>
    </div>
  `;
  clearInterval(S.timer);
  const count = $("#g8Count");
  const tick = () => { if (count) count.textContent = String(Math.max(0, Math.ceil(((game.endsAt || 0) - Date.now()) / 1000))); };
  tick();
  S.timer = setInterval(tick, 200);
}

function g8Titles(game) {
  const stats = game.stats || {};
  const ids = (game.ranking || []).map((p) => p.id);
  const pick = (score, min = 1) => {
    let best = null;
    for (const id of ids) {
      const v = score(stats[id] || {});
      if (v === null || v < min) continue;
      if (!best || v > best.v) best = { id, v };
    }
    return best;
  };
  const sharp = pick((s) => (s.cells >= 5 ? Math.round((s.hits / s.cells) * 100) : null), 0);
  const sinker = pick((s) => s.sinks || 0);
  const unlucky = pick((s) => s.airHit || 0);
  return [
    sharp && { key: "sharp", ...sharp },
    sinker && { key: "sinker", ...sinker },
    unlucky && { key: "unlucky", ...unlucky }
  ].filter(Boolean);
}

// 句尾全形「！」右邊有半格空位，置中時會令成句睇落偏左：收返嗰半格。
function g8Center(text) {
  return /[！？]$/.test(text) ? `<span class="g8-nudge">${esc(text)}</span>` : esc(text);
}

function renderGame8Gameover(game) {
  const t = g8T();
  clearInterval(S.timer);
  const ranking = game.ranking || [];
  const isHost = S.room.hostId === S.playerId;
  const titles = g8Titles(game);
  const rounds = game.winners || [];
  const sc = game.scores || {};
  let hero;
  if (game.mode === "team") {
    const n = sc.navy?.total || 0, p = sc.pirate?.total || 0;
    const win = n > p ? "navy" : p > n ? "pirate" : null;
    const lose = win === "navy" ? "pirate" : "navy";
    hero = `
      <div class="g8-hero">
        <div class="eyebrow">${esc(game.endedEarly ? t.endedEarly : t.roundsDone(rounds.length))} · ${esc(t.modes.team)}</div>
        ${win ? g8Badge(win, 72) : `<span class="g8-hero-tie">${g8Badge("navy", 48)}${g8Badge("pirate", 48)}</span>`}
        <h2 class="g8-big">${g8Center(win ? t.teamWin(t.teams[win]) : t.teamTie)}</h2>
        <div class="g8-score">${win ? `<span>${esc(t.teams[win])}</span><strong>${sc[win]?.total || 0} : ${sc[lose]?.total || 0}</strong><span>${esc(t.teams[lose])}</span>` : `<span>${esc(t.teams.navy)}</span><strong>${n} : ${p}</strong><span>${esc(t.teams.pirate)}</span>`}</div>
        ${win ? `<div class="g8-crew">${(game.teams?.[win] || []).map((id) => `<span>${esc(g8Nick(id))}</span>`).join("")}</div>` : ""}
        ${game.myKey ? `<p class="g8-note center">${esc(t.youAre(t.teams[game.myKey]))} · ${g8Center(win === game.myKey ? t.yourTeamWon : win ? t.revenge : t.teamTie)}</p>` : ""}
      </div>`;
  } else {
    const top = ranking.length ? ranking[0].score : 0;
    const winners = top > 0 ? ranking.filter((p) => p.score === top) : [];
    hero = `
      <div class="g8-hero">
        <div class="eyebrow">${esc(game.endedEarly ? t.endedEarly : t.roundsDone(rounds.length))} · ${esc(t.modes[game.mode])}</div>
        <h2 class="g8-big">${g8Center(winners.length > 1 ? t.tieTitle : winners.length ? t.winTitle(g8Nick(winners[0].id)) : t.noWinner)}</h2>
        ${winners.length ? `<div class="g8-winners">${winners.map((p) => `<div class="g8-win">${game.mode === "duel" && g8SideOf(game, p.id) ? g8Badge(g8SideOf(game, p.id), 40) : ""}<strong>${esc(g8Nick(p.id))}</strong><small>${esc(t.totalLbl)} ${p.score}</small></div>`).join("")}</div>` : ""}
      </div>`;
  }
  const titleHtml = titles.length ? `<div class="g8-titles">${titles.map((x) => `
    <div class="g8-stat"><span class="g8-medal">${G8_MEDALS[x.key]}</span><small>${esc(t.titles[x.key])}</small><strong>${esc(g8Nick(x.id))}</strong><span>${esc(t.titleVal[x.key](x.v))}</span></div>`).join("")}</div>` : "";
  const roundsHtml = rounds.length ? `
    <div class="g8-section"><div class="eyebrow">${esc(t.perRound)}</div>
      <div class="g8-rounds">${rounds.map((r) => !r.keys.length
        ? `<div class="g8-rd">R${r.round} · ${esc(t.drawChip)}</div>`
        : game.mode === "team"
        ? `<div class="g8-rd team-${r.keys[0]}">R${r.round} · ${esc(t.teams[r.keys[0]])}</div>`
        : `<div class="g8-rd">R${r.round} · ${esc(r.keys.map((k) => g8Nick(k)).join("、"))}</div>`).join("")}</div>
    </div>` : "";
  const rankHtml = `<div class="g8-section"><div class="eyebrow">${esc(t.ranking)}</div>${g8ScoreRows(game)}<p class="g8-note g8-rule">${esc(t.scoreRule)}</p></div>`;

  $("#gamePanel").innerHTML = `
    <div class="g8-root g8-result">
      ${hero}
      ${titleHtml}
      ${rankHtml}
      ${roundsHtml}
      <div class="g8-actions">
        <button type="button" class="btn btn-outline" onclick="leaveRoom()">${esc(t.lobby)}</button>
        ${isHost ? `<button type="button" class="btn btn-yellow" onclick="g8Restart()">${esc(t.again)}</button>` : `<p class="g8-note center">${esc(t.waitHost)}</p>`}
      </div>
    </div>
  `;
}

window.g8CellClick = (boardId, r, c) => {
  const game = S.room?.gameState;
  if (!game) return;
  if (game.phase === "placing") {
    const board = game.boards.find((b) => b.id === boardId);
    const own = (board?.ships || []).find((s) => s.owner === S.playerId && s.cells?.some(([a, b]) => a === r && b === c));
    if (own && own.id !== S.g8Sel) {
      S.g8Sel = own.id;
      renderGame8(game);
      return;
    }
    if (!S.g8Sel) return;
    send({ type: "g8:place", shipId: S.g8Sel, r, c, horiz: S.g8Horiz !== false });
    const mine = (board?.myShips || []).filter((s) => s.owner === S.playerId && !s.placed && s.id !== S.g8Sel);
    S.g8Sel = mine[0]?.id || S.g8Sel;
    return;
  }
  if (game.phase === "pick") {
    if (!game.myPick && game.myTarget === boardId) {
      S.g8Aim = { board: boardId, r, c };
      renderGame8(game);
    }
    return;
  }
  if (game.phase !== "turn") return;
  if (game.shooter === S.playerId) {
    S.g8Aim = { board: boardId, r, c };
    renderGame8(game);
    return;
  }
  if (game.mode === "team" && game.cur === game.myKey) send({ type: "g8:ping", r, c });
};

window.g8PickShip = (id) => { S.g8Sel = id; renderGame8(S.room.gameState); };
window.g8Rotate = () => { S.g8Horiz = !(S.g8Horiz !== false); renderGame8(S.room.gameState); };
window.g8Random = () => send({ type: "g8:random" });
window.g8Ready = (ready) => send({ type: "g8:ready", ready });
window.g8PickTarget = (id) => { S.g8Target = id; S.g8Aim = null; renderGame8(S.room.gameState); };
window.g8ToggleView = () => {
  if (S.g8Hold && Date.now() < S.g8Hold.until) {
    const game = S.room.gameState;
    S.g8ShowOwn = S.g8Hold.board !== game.myKey;
    S.g8Hold = null;
  } else S.g8ShowOwn = !S.g8ShowOwn;
  renderGame8(S.room.gameState);
};
window.g8UseCard = (card) => { S.g8Card = S.g8Card === card ? null : card; S.g8ShieldPick = false; renderGame8(S.room.gameState); };
window.g8ToggleShield = () => { S.g8ShieldPick = !S.g8ShieldPick; renderGame8(S.room.gameState); };
window.g8Shield = (shipId) => { S.g8ShieldPick = false; send({ type: "g8:shield", shipId }); };
window.g8Fire = () => {
  const game = S.room?.gameState;
  if (!game || !S.g8Aim) return;
  send({ type: "g8:fire", target: S.g8Aim.board, r: S.g8Aim.r, c: S.g8Aim.c, card: S.g8Card || null });
  S.g8Aim = null;
  if (game.phase !== "pick") S.g8Card = null;
};
window.g8SetMode = (mode) => send({ type: "g8:mode", mode });
window.g8SetBrawl = (style) => send({ type: "g8:brawl", style });
window.g8Restart = () => send({ type: "g8:restart" });
window.g8EndEarly = async () => {
  const ok = await askConfirm(g8T().confirmEnd);
  if (!ok) return;
  send({ type: "g8:end" });
};

function g8AllowedModes(count) {
  if (count <= 2) return ["duel"];
  if (count === 3) return ["brawl"];
  return ["brawl", "team"];
}

function g8LobbyHtml(room) {
  const t = g8T();
  const count = room.players.filter((p) => p.connected).length;
  const allowed = g8AllowedModes(count);
  const chosen = allowed.includes(room.g8Settings?.mode) ? room.g8Settings.mode : allowed[0];
  const isHost = room.hostId === S.playerId;
  const teamLabel = count >= 4 ? `${t.modes.team} ${Math.ceil(count / 2)}v${Math.floor(count / 2)} · ${t.teams.navy} ${t.vs} ${t.teams.pirate}` : t.modes.team;
  const modes = ["duel", "brawl", "team"].map((m) => {
    const ok = allowed.includes(m);
    const note = !ok ? (m === "duel" ? t.onlyTwo : m === "team" ? t.needFour : "") : t.modeDesc[m];
    return `<button type="button" class="g8-mode ${chosen === m ? "on" : ""}" ${ok && isHost ? `onclick="g8SetMode('${m}')"` : "disabled"}>
      <strong>${esc(m === "team" ? teamLabel : t.modes[m])}</strong><small>${esc(note || t.modeDesc[m])}</small>
    </button>`;
  }).join("");
  const style = room.g8Settings?.brawl === "seq" ? "seq" : "sync";
  const styles = chosen === "brawl" ? `
      <div class="label-row" style="margin-top:12px"><span>${esc(isHost ? t.pickStyle : t.hostPicksStyle)}</span></div>
      <div class="g8-modes g8-styles">${["sync", "seq"].map((s) => `
        <button type="button" class="g8-mode ${style === s ? "on" : ""}" ${isHost ? `onclick="g8SetBrawl('${s}')"` : "disabled"}>
          <strong>${esc(t.styles[s])}</strong><small>${esc(t.styleDesc[s])}</small>
        </button>`).join("")}</div>` : "";
  return `
    <div class="g8-lobby">
      <div class="label-row"><span>${esc(isHost ? t.pickMode : t.hostPicks)}</span><span class="notice" style="margin:0">${esc(t.nowPlayers(count))}</span></div>
      <div class="g8-modes">${modes}</div>
      ${styles}
      ${chosen !== "duel" ? `<p class="notice" style="margin:8px 0 0">${esc(t.hotEarly)}</p>` : ""}
    </div>
  `;
}

/* =========================
   Game 9 · 心中有數
========================= */

const G9_TEXT = {
  yue: {
    roundLabel: (r, t) => `ROUND ${r} / ${t}`,
    turnLabel: (i, n) => `第 ${i} / ${n} 位出題`,
    tagPsy: "出題人",
    tagLocked: "已鎖定",
    youPsy: "你係出題人",
    secret: "只有你見到目標位置，唔好俾人偷睇",
    hintLabel: "你嘅提示",
    hintSub: "一個字詞或者一句",
    hintPh: "例如：沙律加芝士醬",
    hintHelp: (l, r) => `諗一樣嘢，喺「${l} ↔ ${r}」之間啱啱好落喺藍色 4 分位`,
    send: "送出提示",
    swap: "換題",
    blankBanner: "空白題！自己出一條光譜再俾提示，有 60 秒",
    blankLeft: "左邊（黃色）",
    blankRight: "右邊（藍色）",
    blankLeftPh: "例如：唔使諗",
    blankRightPh: "例如：諗到頭痕",
    blankRule: "每邊最多 8 個中文字或者 16 個英文字母",
    blankPill: "？",
    blankThinking: (n) => `空白題！${n} 自己出緊光譜…`,
    blankWait: "出題人會自己寫埋光譜兩邊，等陣先知",
    customTag: "出題人自訂光譜",
    errCustomEmpty: "光譜兩邊都要打字。",
    errCustomLong: "每邊最多 8 個中文字或者 16 個英文字母。",
    errCustomSame: "兩邊唔可以一樣。",
    thinking: (n) => `${n} 諗緊提示…`,
    waitHint: "等出題人出提示，可以先諗吓呢條光譜",
    hintOf: (n) => `${n} 嘅提示`,
    dragHelp: "拖個指針去你覺得啱嘅位置",
    fine: "微調",
    lock: "鎖定答案",
    lockedTitle: "已鎖定",
    lockCount: (a, b) => `已鎖定 ${a} / ${b}`,
    psyWatch: "大家估緊，睇吓佢哋有幾明你",
    sliderLabel: (l, r) => `指針位置，0 係「${l}」，100 係「${r}」`,
    target: "目標",
    reveal: "揭曉",
    diffLine: (v, d) => `${v} · 差 ${d}`,
    verdict: { 4: "正中紅心", 3: "好近", 2: "擦邊", 0: "差太遠" },
    noGuess: "冇估到",
    psyGets: (n) => `出題人 ${n} · 攞全隊平均`,
    skipped: "出題人夠鐘都未出提示，呢題跳過",
    nextPsy: (n, i, t) => `下個出題人：${n}（第 ${i} / ${t} 位）`,
    nextRound: (r, n) => `入 Round ${r} · 下個出題人：${n}`,
    last: "最後一題，準備結算",
    you: "你",
    endedEarly: "提前結算",
    done: (n) => `一共玩咗 ${n} 題`,
    winTitle: "心中最有數！",
    tieTitle: "心中一樣咁有數！",
    noWinner: "今局冇人得分",
    ranking: "排名",
    bulls: (n) => `正中紅心 ${n} 次`,
    lobby: "返大堂",
    again: "再玩一局",
    waitHost: "等房主決定再玩定散",
    endEarly: "提前結算",
    confirmEnd: "肯定提前結算？之後就唔可以再繼續呢局。",
    errEmpty: "打咗提示先。",
    errLong: "提示最多 20 個字。",
    lobbyLine: (r, s) => `${r} round · 估 ${s} 秒 · 出提示 45 秒（空白題 60 秒）· 香港版`,
    lobbyCount: (n, q, a, b) => `而家 ${n} 人：共 ${q} 題 · 約 ${a}–${b} 分鐘`,
    lobbyNote: "每個 round 入面，每人輪流做一次出題人",
    preview: (q, a, b) => `例如 4 個人玩：共 ${q} 題 · 約 ${a}–${b} 分鐘`
  },
  zh: {
    roundLabel: (r, t) => `ROUND ${r} / ${t}`,
    turnLabel: (i, n) => `第 ${i} / ${n} 位出題`,
    tagPsy: "出題人",
    tagLocked: "已鎖定",
    youPsy: "你是出題人",
    secret: "只有你看得到目標位置，別讓其他人偷看",
    hintLabel: "你的提示",
    hintSub: "一個詞語或一句話",
    hintPh: "例如：沙拉加起司醬",
    hintHelp: (l, r) => `想一樣事物，在「${l} ↔ ${r}」之間剛好落在藍色 4 分區`,
    send: "送出提示",
    swap: "換題",
    blankBanner: "空白題！請自行設定光譜再給提示，限時 60 秒",
    blankLeft: "左邊（黃色）",
    blankRight: "右邊（藍色）",
    blankLeftPh: "例如：不用思考",
    blankRightPh: "例如：想破頭",
    blankRule: "每邊最多 8 個中文字或 16 個英文字母",
    blankPill: "？",
    blankThinking: (n) => `空白題！${n} 正在自訂光譜…`,
    blankWait: "出題人會自行寫下光譜兩端，稍後揭曉",
    customTag: "出題人自訂光譜",
    errCustomEmpty: "光譜兩邊都要填寫。",
    errCustomLong: "每邊最多 8 個中文字或 16 個英文字母。",
    errCustomSame: "兩邊不能一樣。",
    thinking: (n) => `${n} 正在想提示…`,
    waitHint: "等待出題人給提示，可以先想想這條光譜",
    hintOf: (n) => `${n} 的提示`,
    dragHelp: "把指針拖到你認為正確的位置",
    fine: "微調",
    lock: "鎖定答案",
    lockedTitle: "已鎖定",
    lockCount: (a, b) => `已鎖定 ${a} / ${b}`,
    psyWatch: "大家正在猜，看看他們有多懂你",
    sliderLabel: (l, r) => `指針位置，0 是「${l}」，100 是「${r}」`,
    target: "目標",
    reveal: "揭曉",
    diffLine: (v, d) => `${v} · 相差 ${d}`,
    verdict: { 4: "正中紅心", 3: "非常接近", 2: "擦邊", 0: "相差太遠" },
    noGuess: "沒有作答",
    psyGets: (n) => `出題人 ${n} · 獲得全隊平均分`,
    skipped: "出題人超時未給提示，本題跳過",
    nextPsy: (n, i, t) => `下一位出題人：${n}（第 ${i} / ${t} 位）`,
    nextRound: (r, n) => `進入 Round ${r} · 下一位出題人：${n}`,
    last: "最後一題，準備結算",
    you: "你",
    endedEarly: "提前結算",
    done: (n) => `共進行了 ${n} 題`,
    winTitle: "心中最有數！",
    tieTitle: "心中同樣有數！",
    noWinner: "本局沒有人得分",
    ranking: "排名",
    bulls: (n) => `正中紅心 ${n} 次`,
    lobby: "返回大廳",
    again: "再玩一局",
    waitHost: "等待房主決定是否再玩",
    endEarly: "提前結算",
    confirmEnd: "確定要提前結算嗎？結算後無法繼續本局。",
    errEmpty: "請先輸入提示。",
    errLong: "提示最多 20 個字。",
    lobbyLine: (r, s) => `${r} 回合 · 猜測 ${s} 秒 · 出提示 45 秒（空白題 60 秒）· 台灣版`,
    lobbyCount: (n, q, a, b) => `目前 ${n} 人：共 ${q} 題 · 約 ${a}–${b} 分鐘`,
    lobbyNote: "每一回合中，每人輪流擔任一次出題人",
    preview: (q, a, b) => `以 4 人為例：共 ${q} 題 · 約 ${a}–${b} 分鐘`
  }
};

const G9_HINT_MAX = 20;
const G9_SPEC_MAX_UNITS = 16;

// 中文字（同全形符號）算 2，英文字母算 1；每邊上限 16，即係中文 8 字或者英文 16 個字母。
function g9Units(str) {
  let n = 0;
  for (const ch of String(str || "")) n += ch.codePointAt(0) >= 0x2E80 ? 2 : 1;
  return n;
}
const G9_ZONES = [
  { from: -10, to: -6, pts: 2, fill: "#F5B82E" },
  { from: -6, to: -2, pts: 3, fill: "#F26A3D" },
  { from: -2, to: 2, pts: 4, fill: "#5FA8C6" },
  { from: 2, to: 6, pts: 3, fill: "#F26A3D" },
  { from: 6, to: 10, pts: 2, fill: "#F5B82E" }
];

function g9T(lang) {
  const key = lang || (S.room?.language === "zh" ? "zh" : "yue");
  return G9_TEXT[key === "zh" ? "zh" : "yue"];
}

// 揭曉轉盤上面嘅名牌：用名嘅第一個字；同其他人撞（例如「阿明」「阿詩」）就用最後一個字，再撞就用頭兩個字。
function g9Initial(id) {
  const chars = (n) => [...(n || "?")];
  const players = S.room?.players || [];
  const mine = chars(players.find((p) => p.id === id)?.nickname);
  const others = players.filter((p) => p.id !== id).map((p) => chars(p.nickname));
  const first = mine[0];
  if (!others.some((o) => o[0] === first)) return first;
  const last = mine[mine.length - 1];
  if (mine.length > 1 && !others.some((o) => o[0] === last || o[o.length - 1] === last)) return last;
  return mine.slice(0, 2).join("");
}

function g9Nick(id) {
  if (id && id === S.playerId) return g9T().you;
  return S.room?.players?.find((p) => p.id === id)?.nickname || "玩家";
}

// 每題大約 1–1.5 分鐘（出提示 ≤45 秒 + 估 + 揭曉）。
function g9Estimate(questions) {
  return [questions, Math.ceil(questions * 1.5)];
}

function renderG9Preview() {
  const box = $("#g9Preview");
  if (!box) return;
  const t = g9T(S.selectedLanguage === "zh" ? "zh" : "yue");
  const q = 4 * (S.g9Rounds || 2);
  const [a, b] = g9Estimate(q);
  box.textContent = t.preview(q, a, b);
}

function g9LobbyHtml(room) {
  const t = g9T();
  const st = room.g9Settings;
  const n = room.players.filter((p) => p.connected).length;
  const q = n * st.rounds;
  const [a, b] = g9Estimate(q);
  return `
    <p class="notice" style="margin:10px 0 0">${esc(t.lobbyLine(st.rounds, Math.round(st.guessMs / 1000)))}</p>
    <div class="g9-lobby">
      <strong>${esc(t.lobbyCount(n, q, a, b))}</strong>
      <small>${esc(t.lobbyNote)}</small>
    </div>
  `;
}

/* ---- 轉盤 ---- */

function g9Pt(v, r) {
  const a = Math.PI * (1 - v / 100);
  return [+(170 + r * Math.cos(a)).toFixed(2), +(170 - r * Math.sin(a)).toFixed(2)];
}

function g9Sector(v1, v2) {
  const a = Math.max(0, Math.min(100, v1));
  const b = Math.max(0, Math.min(100, v2));
  if (b - a <= 0) return "";
  const [x1, y1] = g9Pt(a, 156);
  const [x2, y2] = g9Pt(b, 156);
  return `M170 170 L${x1} ${y1} A156 156 0 0 1 ${x2} ${y2} Z`;
}

function g9Ticks() {
  let d = "";
  for (let v = 0; v <= 100; v += 5) {
    const [x1, y1] = g9Pt(v, v % 25 === 0 ? 138 : 146);
    const [x2, y2] = g9Pt(v, 156);
    d += `M${x1} ${y1}L${x2} ${y2}`;
  }
  return d;
}

// opts: target（null 就唔顯示分區）、value（自己支指針）、marks（揭曉時各人指針）、interactive、label
function g9DialSvg(opts = {}) {
  const T = opts.target;
  let zones = "";
  if (T !== null && T !== undefined) {
    zones = G9_ZONES.map((z) => {
      const d = g9Sector(T + z.from, T + z.to);
      if (!d) return "";
      const lo = Math.max(0, T + z.from);
      const hi = Math.min(100, T + z.to);
      const label = hi - lo >= 2.5
        ? (() => { const [x, y] = g9Pt((lo + hi) / 2, 128); return `<text x="${x}" y="${y}" class="g9-zone-n">${z.pts}</text>`; })()
        : "";
      return `<path d="${d}" fill="${z.fill}"></path>${label}`;
    }).join("");
  }

  const marks = (opts.marks || []).map((m) => {
    const [x, y] = g9Pt(m.value, 130);
    return `
      <line x1="170" y1="170" x2="${x}" y2="${y}" class="g9-mark-line ${m.me ? "me" : ""}"></line>
      <g class="g9-mark ${m.me ? "me" : ""}">
        <circle cx="${x}" cy="${y}" r="14"></circle>
        <text x="${x}" y="${y}">${esc(m.label)}</text>
      </g>`;
  }).join("");

  let needle = "";
  if (opts.value !== null && opts.value !== undefined) {
    const [x, y] = g9Pt(opts.value, 132);
    const live = !!opts.interactive;
    needle = `
      <line ${live ? 'id="g9Needle"' : ""} x1="170" y1="170" x2="${x}" y2="${y}" class="g9-needle"></line>
      <circle ${live ? 'id="g9Knob"' : ""} cx="${x}" cy="${y}" r="11" class="g9-knob"></circle>`;
  }

  const a11y = opts.interactive
    ? `id="g9Dial" tabindex="0" role="slider" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${opts.value}" aria-label="${esc(opts.label || "")}"`
    : `role="img" aria-label="${esc(opts.label || "")}"`;

  return `
    <svg class="g9-dial ${opts.interactive ? "live" : ""}" viewBox="0 0 340 180" ${a11y}>
      <path d="M10 170 A160 160 0 0 1 330 170 Z" class="g9-face"></path>
      ${zones}
      <path d="${g9Ticks()}" class="g9-ticks"></path>
      ${marks}
      ${needle}
      <circle cx="170" cy="170" r="20" class="g9-hub"></circle>
      <circle cx="170" cy="170" r="7" class="g9-hub-dot"></circle>
    </svg>
  `;
}

function g9SpectrumRow(sp) {
  if (!sp) return "";
  return `
    <div class="g9-spec">
      <span class="g9-end left">← ${esc(sp.left)}</span>
      ${sp.custom ? `<span class="g9-custom-tag">${esc(g9T().customTag)}</span>` : ""}
      <span class="g9-end right">${esc(sp.right)} →</span>
    </div>
  `;
}

function g9Head(game, pill) {
  const t = g9T();
  return `
    <div class="g9-head">
      <div>
        <div class="eyebrow">${esc(t.roundLabel(game.round, game.totalRounds))} · ${esc(t.turnLabel(game.turnIndex + 1, game.turnCount))}</div>
        ${pill ? `<span class="g9-pill">${esc(pill)}</span>` : ""}
      </div>
      ${game.endsAt && game.phase !== "gameover" ? `<div id="time" class="timer"></div>` : ""}
    </div>
  `;
}

/* ---- 主畫面 ---- */

function renderGame9(game) {
  const me = S.playerId;
  const isPsy = game.psychicId === me;
  const isGuesser = (game.guesserIds || []).includes(me);
  const locked = game.myGuess !== null && game.myGuess !== undefined;

  // 估緊嘅時候，其他人鎖定唔使成個畫面重畫（費事打斷拖緊嘅指針），淨係更新數字。
  const key = JSON.stringify([
    game.phase, game.turnNo, game.spectrum?.id, game.spectrum?.left, game.spectrum?.right, game.swapsLeft, game.hint, locked,
    game.target, S.room?.language, game.skipped,
    game.phase === "gameover" ? (game.ranking || []).map((p) => p.id + p.score).join() : ""
  ]);
  if (S.g9Key === key && $("#gamePanel .g9-root")) {
    g9UpdateLockCount(game);
    return;
  }
  S.g9Key = key;

  if (game.phase === "gameover") return renderGame9Gameover(game);
  if (game.phase === "reveal") return renderGame9Reveal(game);
  if (game.phase === "hint") return isPsy ? renderGame9Psychic(game) : renderGame9WaitHint(game);
  if (game.phase === "guess") {
    if (isGuesser && !locked) return renderGame9Guess(game);
    return renderGame9Watch(game, isPsy);
  }
}

function g9UpdateLockCount(game) {
  const el = $("#g9LockCount");
  if (el) el.textContent = g9T().lockCount((game.lockedIds || []).length, (game.guesserIds || []).length);
}

function renderGame9Psychic(game) {
  const t = g9T();
  const sp = game.spectrum || { left: "", right: "" };
  const blank = !!game.blank;
  if (S.g9DraftTurn !== game.turnNo) {
    S.g9Draft = "";
    S.g9CustomL = "";
    S.g9CustomR = "";
  }
  S.g9DraftTurn = game.turnNo;
  const left = blank ? (S.g9CustomL.trim() || t.blankPill) : sp.left;
  const right = blank ? (S.g9CustomR.trim() || t.blankPill) : sp.right;

  $("#gamePanel").innerHTML = `
    <div class="g9-root">
      ${g9Head(game, t.youPsy)}
      ${blank ? `<div class="g9-blank-banner">${esc(t.blankBanner)}</div>` : ""}
      <div class="g9-secret">
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"></path><circle cx="12" cy="12" r="3"></circle></svg>
        <span>${esc(t.secret)}</span>
      </div>
      <div class="g9-board">
        ${g9DialSvg({ target: game.target, label: `${t.target} ${game.target}` })}
        <div class="g9-spec-row">
          <span class="g9-end left" id="g9PillL">← ${esc(left)}</span>
          ${blank ? "" : `
            <button type="button" class="g9-swap" onclick="g9Swap()" ${game.swapsLeft > 0 ? "" : "disabled"}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 0 1 15.5-6.2L21 8"></path><path d="M21 3v5h-5"></path><path d="M21 12a9 9 0 0 1-15.5 6.2L3 16"></path><path d="M3 21v-5h5"></path></svg>
              ${esc(t.swap)} (${game.swapsLeft || 0})
            </button>`}
          <span class="g9-end right" id="g9PillR">${esc(right)} →</span>
        </div>
      </div>
      <form class="g9-hint-form" onsubmit="event.preventDefault();g9SendHint()">
        ${blank ? `
          <div class="g9-custom-fields">
            <label><span>${esc(t.blankLeft)}</span><input id="g9CustomL" type="text" maxlength="40" autocomplete="off" placeholder="${esc(t.blankLeftPh)}" value="${esc(S.g9CustomL)}"></label>
            <label><span>${esc(t.blankRight)}</span><input id="g9CustomR" type="text" maxlength="40" autocomplete="off" placeholder="${esc(t.blankRightPh)}" value="${esc(S.g9CustomR)}"></label>
          </div>
          <p class="g9-help">${esc(t.blankRule)}</p>
        ` : ""}
        <label class="g9-hint-field">
          <span class="g9-label"><span>${esc(t.hintLabel)}</span><span id="g9HintLen">${[...S.g9Draft].length} / ${G9_HINT_MAX}</span></span>
          <input id="g9Hint" type="text" maxlength="${G9_HINT_MAX * 2}" autocomplete="off" placeholder="${esc(t.hintPh)}" value="${esc(S.g9Draft)}">
        </label>
        <p class="g9-help" id="g9HintHelp">${esc(t.hintHelp(left, right))}</p>
        <button type="submit" class="btn btn-yellow g9-cta">${esc(t.send)}</button>
      </form>
    </div>
  `;

  const input = $("#g9Hint");
  input?.addEventListener("input", () => {
    S.g9Draft = input.value;
    const n = [...input.value.trim()].length;
    const len = $("#g9HintLen");
    if (len) {
      len.textContent = `${n} / ${G9_HINT_MAX}`;
      len.classList.toggle("over", n > G9_HINT_MAX);
    }
  });
  // 空白題：一路打字，上面兩粒光譜掣同提示說明即時跟住變。
  const sync = () => {
    const l = S.g9CustomL.trim() || t.blankPill;
    const r = S.g9CustomR.trim() || t.blankPill;
    const pl = $("#g9PillL"), pr = $("#g9PillR"), help = $("#g9HintHelp");
    if (pl) pl.textContent = `← ${l}`;
    if (pr) pr.textContent = `${r} →`;
    if (help) help.textContent = t.hintHelp(l, r);
  };
  for (const [id, key] of [["g9CustomL", "g9CustomL"], ["g9CustomR", "g9CustomR"]]) {
    const el = $("#" + id);
    el?.addEventListener("input", () => {
      S[key] = el.value;
      el.classList.toggle("over", g9Units(el.value.trim()) > G9_SPEC_MAX_UNITS);
      sync();
    });
    el?.classList.toggle("over", g9Units((el?.value || "").trim()) > G9_SPEC_MAX_UNITS);
  }
  if (window.matchMedia("(pointer:fine)").matches) (blank ? $("#g9CustomL") : input)?.focus();
  startTimer($("#time"), game.endsAt);
}

function renderGame9WaitHint(game) {
  const t = g9T();
  $("#gamePanel").innerHTML = `
    <div class="g9-root">
      ${g9Head(game, t.tagPsy + "：" + g9Nick(game.psychicId))}
      <h2 class="g9-big">${esc(game.blank ? t.blankThinking(g9Nick(game.psychicId)) : t.thinking(g9Nick(game.psychicId)))}</h2>
      <div class="g9-board">
        ${g9DialSvg({ label: game.blank ? t.blankWait : t.waitHint })}
        ${game.blank
          ? `<div class="g9-spec"><span class="g9-end left">← ${esc(t.blankPill)}</span><span class="g9-end right">${esc(t.blankPill)} →</span></div>`
          : g9SpectrumRow(game.spectrum)}
      </div>
      <p class="g9-note">${esc(game.blank ? t.blankWait : t.waitHint)}</p>
    </div>
  `;
  startTimer($("#time"), game.endsAt);
}

function g9HintCard(game) {
  const t = g9T();
  return `
    <div class="g9-hint-card">
      <div class="g9-hint-eyebrow">${esc(t.hintOf(g9Nick(game.psychicId)))}${game.spectrum?.custom ? ` · ${esc(t.customTag)}` : ""}</div>
      <div class="g9-hint-text">${esc(game.hint)}</div>
    </div>
  `;
}

function renderGame9Guess(game) {
  const t = g9T();
  S.g9Vals = S.g9Vals || {};
  if (S.g9Vals[game.turnNo] === undefined) S.g9Vals[game.turnNo] = 50;
  const v = S.g9Vals[game.turnNo];
  const sp = game.spectrum || { left: "", right: "" };

  $("#gamePanel").innerHTML = `
    <div class="g9-root">
      ${g9Head(game, t.tagPsy + "：" + g9Nick(game.psychicId))}
      ${g9HintCard(game)}
      <div class="g9-board">
        ${g9DialSvg({ value: v, interactive: true, label: t.sliderLabel(sp.left, sp.right) })}
        <div class="g9-spec-row">
          <span class="g9-end left">← ${esc(sp.left)}</span>
          <strong id="g9Val" class="g9-val">${v}</strong>
          <span class="g9-end right">${esc(sp.right)} →</span>
        </div>
        <label class="g9-fine">
          <span>${esc(t.fine)}</span>
          <input id="g9Range" type="range" min="0" max="100" step="1" value="${v}" aria-label="${esc(t.sliderLabel(sp.left, sp.right))}">
        </label>
      </div>
      <p class="g9-note"><span>${esc(t.dragHelp)}</span> · <span id="g9LockCount">${esc(t.lockCount((game.lockedIds || []).length, (game.guesserIds || []).length))}</span></p>
      <button type="button" class="btn btn-dark g9-cta" onclick="g9Lock()">${esc(t.lock)}</button>
    </div>
  `;

  g9BindDial(game.turnNo);
  startTimer($("#time"), game.endsAt);
}

function g9SetVal(turnNo, v) {
  v = Math.max(0, Math.min(100, Math.round(v)));
  if (Math.floor(v / 5) !== Math.floor((S.g9Vals[turnNo] ?? v) / 5)) window.SFX?.play("g9_dial");
  S.g9Vals[turnNo] = v;
  const [x, y] = g9Pt(v, 132);
  $("#g9Needle")?.setAttribute("x2", x);
  $("#g9Needle")?.setAttribute("y2", y);
  $("#g9Knob")?.setAttribute("cx", x);
  $("#g9Knob")?.setAttribute("cy", y);
  $("#g9Dial")?.setAttribute("aria-valuenow", v);
  const out = $("#g9Val");
  if (out) out.textContent = String(v);
  const range = $("#g9Range");
  if (range && Number(range.value) !== v) range.value = String(v);
}

function g9BindDial(turnNo) {
  const svg = $("#g9Dial");
  if (!svg) return;
  let dragging = false;
  const valueAt = (e) => {
    const r = svg.getBoundingClientRect();
    const x = (e.clientX - r.left) * (340 / r.width);
    const y = (e.clientY - r.top) * (180 / r.height);
    const a = Math.atan2(Math.max(170 - y, 0.0001), x - 170);
    return (1 - a / Math.PI) * 100;
  };
  svg.addEventListener("pointerdown", (e) => {
    dragging = true;
    try { svg.setPointerCapture(e.pointerId); } catch {}
    g9SetVal(turnNo, valueAt(e));
    e.preventDefault();
  });
  svg.addEventListener("pointermove", (e) => { if (dragging) g9SetVal(turnNo, valueAt(e)); });
  const stop = () => { dragging = false; };
  svg.addEventListener("pointerup", stop);
  svg.addEventListener("pointercancel", stop);
  svg.addEventListener("keydown", (e) => {
    const cur = S.g9Vals[turnNo];
    const step = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1, PageDown: -10, PageUp: 10 }[e.key];
    if (step !== undefined) { g9SetVal(turnNo, cur + step); e.preventDefault(); }
    else if (e.key === "Home") { g9SetVal(turnNo, 0); e.preventDefault(); }
    else if (e.key === "End") { g9SetVal(turnNo, 100); e.preventDefault(); }
  });
  $("#g9Range")?.addEventListener("input", (e) => g9SetVal(turnNo, Number(e.target.value)));
}

function renderGame9Watch(game, isPsy) {
  const t = g9T();
  const mine = game.myGuess;
  const sp = game.spectrum || { left: "", right: "" };
  $("#gamePanel").innerHTML = `
    <div class="g9-root">
      ${g9Head(game, isPsy ? t.youPsy : t.lockedTitle)}
      ${g9HintCard(game)}
      <div class="g9-board">
        ${isPsy
          ? g9DialSvg({ target: game.target, label: `${t.target} ${game.target}` })
          : g9DialSvg({ value: mine, label: `${mine}` })}
        <div class="g9-spec-row">
          <span class="g9-end left">← ${esc(sp.left)}</span>
          ${isPsy ? "" : `<strong class="g9-val">${mine ?? ""}</strong>`}
          <span class="g9-end right">${esc(sp.right)} →</span>
        </div>
      </div>
      <p class="g9-note">${isPsy ? `${esc(t.psyWatch)} · ` : ""}<span id="g9LockCount">${esc(t.lockCount((game.lockedIds || []).length, (game.guesserIds || []).length))}</span></p>
    </div>
  `;
  startTimer($("#time"), game.endsAt);
}

function renderGame9Reveal(game) {
  const t = g9T();
  const sp = game.spectrum || { left: "", right: "" };
  const next = game.next || {};
  let nextLine = "";
  if (next.last) nextLine = t.last;
  else if (next.psychicId) {
    nextLine = next.round !== game.round
      ? t.nextRound(next.round, g9Nick(next.psychicId))
      : t.nextPsy(g9Nick(next.psychicId), (next.turnIndex ?? 0) + 1, game.turnCount);
  }

  if (game.skipped || !game.result) {
    $("#gamePanel").innerHTML = `
      <div class="g9-root">
        ${g9Head(game, t.reveal)}
        <h2 class="g9-big">${esc(t.skipped)}</h2>
        <div class="g9-board">
          ${g9DialSvg({ target: game.target, label: `${t.target} ${game.target ?? ""}` })}
          ${game.blank && !sp.left
            ? `<div class="g9-spec"><span class="g9-end left">← ${esc(t.blankPill)}</span><span class="g9-end right">${esc(t.blankPill)} →</span></div>`
            : g9SpectrumRow(sp)}
        </div>
        <p class="g9-note g9-push">${esc(nextLine)}</p>
      </div>
    `;
    startTimer($("#time"), game.endsAt);
    return;
  }

  const r = game.result;
  const marks = r.guesses.map((g) => ({ value: g.value, label: g9Initial(g.id), me: g.id === S.playerId }));
  // 自己支指針畫最後，唔會俾人遮住。
  marks.sort((a, b) => Number(a.me) - Number(b.me));

  const rows = r.guesses.map((g) => `
    <div class="g9-row ${g.id === S.playerId ? "me" : ""} ${g.points === 4 ? "bull" : ""}">
      <div class="g9-row-main">
        <strong>${esc(g9Nick(g.id))}</strong>
        <small>${esc(t.diffLine(g.value, g.diff))} · ${esc(t.verdict[g.points])}</small>
      </div>
      <b class="${g.points ? "" : "zero"}">+${g.points}</b>
    </div>
  `).join("");
  const missing = (r.missing || []).map((id) => `
    <div class="g9-row miss"><div class="g9-row-main"><strong>${esc(g9Nick(id))}</strong><small>${esc(t.noGuess)}</small></div><b class="zero">+0</b></div>
  `).join("");

  $("#gamePanel").innerHTML = `
    <div class="g9-root">
      ${g9Head(game, t.reveal)}
      <div class="g9-reveal-top">
        ${g9HintCard(game)}
        <div class="g9-target"><span>${esc(t.target)}</span><strong>${r.target}</strong></div>
      </div>
      <div class="g9-board">
        ${g9DialSvg({ target: r.target, marks, label: `${t.target} ${r.target}` })}
        ${g9SpectrumRow(sp)}
      </div>
      <div class="g9-rows">${rows}${missing}</div>
      <div class="g9-psy-row"><span>${esc(t.psyGets(g9Nick(game.psychicId)))}</span><b>+${r.psychicPoints}</b></div>
      <p class="g9-note g9-push">${esc(nextLine)}</p>
    </div>
  `;
  startTimer($("#time"), game.endsAt);
}

function renderGame9Gameover(game) {
  const t = g9T();
  clearInterval(S.timer);
  const ranking = game.ranking || [];
  const top = ranking.length ? ranking[0].score : 0;
  const winners = top > 0 ? ranking.filter((p) => p.score === top) : [];
  const isHost = S.room.hostId === S.playerId;
  const rankOf = (score) => 1 + ranking.filter((p) => p.score > score).length;

  $("#gamePanel").innerHTML = `
    <div class="g9-root g9-result">
      <div>
        <div class="eyebrow">${esc(game.endedEarly ? t.endedEarly : t.done(game.turnNo || 0))}</div>
        <h2 class="g9-big">${esc(winners.length > 1 ? t.tieTitle : winners.length ? t.winTitle : t.noWinner)}</h2>
      </div>
      ${winners.length ? `
        <div class="g9-winners">
          ${winners.map((p) => `
            <div class="g9-win">
              <svg class="g9-win-icon" width="64" height="40" viewBox="0 0 64 40" aria-hidden="true">
                <path d="M4 36 A28 28 0 0 1 60 36 Z" fill="#fff" stroke="#1f2740" stroke-width="3" stroke-linejoin="round"/>
                <path d="M32 36 L26.2 10.6 A26 26 0 0 1 37.8 10.6 Z" fill="#5FA8C6"/>
                <path d="M32 36 L32 12" stroke="#E0284A" stroke-width="4" stroke-linecap="round"/>
                <circle cx="32" cy="36" r="5.5" fill="#E0284A" stroke="#1f2740" stroke-width="2.5"/>
              </svg>
              <strong>${esc(g9Nick(p.id))}</strong>
              <small>${p.score} 分 · ${esc(t.bulls(p.bulls || 0))}</small>
            </div>
          `).join("")}
        </div>
      ` : ""}
      <div>
        <div class="eyebrow">${esc(t.ranking)}</div>
        <div class="g9-rank">
          ${ranking.map((p) => `
            <div class="g9-rank-row ${winners.some((w) => w.id === p.id) ? "first" : ""} ${p.id === S.playerId ? "me" : ""}">
              <span>${rankOf(p.score)}</span>
              <span class="g9-rank-name">${esc(p.nickname)}${p.id === S.playerId ? `（${esc(t.you)}）` : ""}<small>${esc(t.bulls(p.bulls || 0))}</small></span>
              <b>${p.score}</b>
            </div>
          `).join("")}
        </div>
      </div>
      <div class="g9-actions">
        <button type="button" class="btn btn-outline" onclick="leaveRoom()">${esc(t.lobby)}</button>
        ${isHost ? `<button type="button" class="btn btn-dark" onclick="g9Restart()">${esc(t.again)}</button>` : `<p class="g9-note">${esc(t.waitHost)}</p>`}
      </div>
    </div>
  `;
}

window.g9Swap = () => {
  send({ type: "g9:swap" });
};

window.g9SendHint = () => {
  const t = g9T();
  const game = S.room?.gameState;
  const input = $("#g9Hint");
  const text = (input?.value || "").replace(/\s+/g, " ").trim();
  let left, right;
  if (game?.blank) {
    left = ($("#g9CustomL")?.value || "").replace(/\s+/g, " ").trim();
    right = ($("#g9CustomR")?.value || "").replace(/\s+/g, " ").trim();
    if (!left || !right) { flash(t.errCustomEmpty); (left ? $("#g9CustomR") : $("#g9CustomL"))?.focus(); return; }
    if (g9Units(left) > G9_SPEC_MAX_UNITS || g9Units(right) > G9_SPEC_MAX_UNITS) { flash(t.errCustomLong); return; }
    if (left.toLowerCase() === right.toLowerCase()) { flash(t.errCustomSame); return; }
  }
  if (!text) { flash(t.errEmpty); input?.focus(); return; }
  if ([...text].length > G9_HINT_MAX) { flash(t.errLong); input?.focus(); return; }
  send({ type: "g9:hint", text, left, right });
};

window.g9Lock = () => {
  const game = S.room?.gameState;
  if (!game || game.phase !== "guess") return;
  const v = S.g9Vals?.[game.turnNo];
  send({ type: "g9:guess", value: Number.isInteger(v) ? v : 50 });
};

window.g9Restart = () => {
  send({ type: "g9:restart" });
};

window.g9EndEarly = async () => {
  const ok = await askConfirm(g9T().confirmEnd);
  if (!ok) return;
  send({ type: "g9:end" });
};

// 首頁地區：要等全部函數同常數準備好先套用
applyRegion(S.region);


/* =========================
   Sync 唔 Sync · 相遇模式結算 + 結果圖（canvas 畫，手機長按儲存）
========================= */

const G6_MEET_COLORS = [
  { strong: "#B9DD5B", soft: "#EEF6D3" },
  { strong: "#FFB3C7", soft: "#FFE6EC" },
  { strong: "#AFCBE3", soft: "#E3EEF7" },
  { strong: "#F2D965", soft: "#FBF3C8" }
];
const G6_MEET_ROWS = 8; // 結果圖最多顯示最後 8 次

function g6MeetTitle(game) {
  const r = game.meetResult || {};
  if (r.met) return lz(`我哋喺第 ${r.attempt} 次相遇咗`, `我們在第 ${r.attempt} 次相遇了`);
  if (game.endedEarly) return lz(`估咗 ${r.attempt || 0} 次，未相遇`, `猜了 ${r.attempt || 0} 次，還沒相遇`);
  return lz(`${r.attempt} 次都未相遇`, `${r.attempt} 次都沒有相遇`);
}

function g6RoundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function g6FitText(ctx, text, maxW, size, weight, family) {
  let s = size;
  ctx.font = `${weight} ${s}px ${family}`;
  while (s > 10 && ctx.measureText(text).width > maxW) {
    s -= 1;
    ctx.font = `${weight} ${s}px ${family}`;
  }
  return s;
}

// opts.full：畫齊全部次數嘅長圖（儲存用）；唔係就只畫最後 8 次（網頁展示用）。
async function g6MeetImage(game, opts = {}) {
  const r = game.meetResult || {};
  const players = game.meetPlayers || [];
  const history = game.history || [];
  const n = Math.max(1, players.length);
  const finalRow = r.met ? history[history.length - 1] : null;
  const earlier = r.met ? history.slice(0, -1) : history;
  const maxEarlier = r.met ? G6_MEET_ROWS - 1 : G6_MEET_ROWS;
  const shown = opts.full ? earlier : earlier.slice(-maxEarlier);
  const hiddenCount = earlier.length - shown.length;

  try {
    await Promise.all([
      document.fonts?.load?.('700 30px "Fredoka"'),
      document.fonts?.load?.('900 14px "Nunito"'),
      document.fonts?.load?.('800 14px "Nunito"')
    ]);
  } catch {}

  const W = 390, pad = 20, labelW = 46, gap = 6;
  const cellW = (W - pad * 2 - labelW - gap * n) / n;
  const rowH = 36, finalH = 76;
  let H = 22 + 22 + 12 + 40 + 14 + 30 + 10;
  if (hiddenCount > 0) H += 22;
  H += shown.length * (rowH + gap);
  if (finalRow) H += finalH + gap + 6;
  if (!history.length) H += 40;
  const mergedNote = r.met && (r.mergedIds || []).length;
  H += (mergedNote ? 26 : 0) + 18 + 34;

  // 長圖要控制像素：手機瀏覽器 canvas 大約上限 1600 萬像素、單邊 32000 像素。
  const scale = Math.max(1, Math.min(3, Math.sqrt(15000000 / (W * H)), 30000 / H));
  const canvas = document.createElement("canvas");
  canvas.width = W * scale;
  canvas.height = H * scale;
  const ctx = canvas.getContext("2d");
  ctx.scale(scale, scale);
  const ink = "#1f2740", sub = "#4b5470";
  const fred = '"Fredoka", "Nunito", system-ui, sans-serif';
  const nun = '"Nunito", system-ui, sans-serif';

  ctx.fillStyle = "#FEFEF2";
  ctx.fillRect(0, 0, W, H);
  ctx.textBaseline = "middle";

  // 頂部遊戲名
  let y = 22 + 11;
  ctx.font = `900 13px ${nun}`;
  const brand = lz("Sync 唔 Sync · 相遇模式", "Sync 唔 Sync · 相遇模式");
  const bw = ctx.measureText(brand).width + 26;
  const bx = (W - bw) / 2;
  g6RoundRect(ctx, bx, y - 9, 18, 18, 6);
  ctx.fillStyle = "#B9DD5B"; ctx.fill();
  ctx.lineWidth = 2; ctx.strokeStyle = ink; ctx.stroke();
  ctx.fillStyle = ink; ctx.textAlign = "left";
  ctx.fillText(brand, bx + 26, y + 1);

  // 標題
  y += 11 + 12 + 20;
  const title = g6MeetTitle(game);
  ctx.textAlign = "center";
  g6FitText(ctx, title, W - pad * 2, 30, 700, fred);
  ctx.fillStyle = ink;
  ctx.fillText(title, W / 2, y);

  // 玩家欄頭
  y += 20 + 14 + 15;
  players.forEach((p, i) => {
    const c = G6_MEET_COLORS[i % G6_MEET_COLORS.length];
    const cx = pad + labelW + gap + i * (cellW + gap);
    const name = p.nickname;
    ctx.font = `900 13px ${nun}`;
    const nameW = Math.min(ctx.measureText(name).width, cellW - 34);
    const total = 26 + 6 + nameW;
    const sx = cx + (cellW - total) / 2;
    ctx.beginPath(); ctx.arc(sx + 13, y, 13, 0, Math.PI * 2); ctx.fillStyle = c.strong; ctx.fill();
    ctx.fillStyle = ink; ctx.textAlign = "center"; ctx.font = `900 12px ${nun}`;
    const chars = Array.from(name);
    const initial = chars.length >= 2 && /^[阿小老]$/.test(chars[0]) ? chars[1] : chars[0];
    ctx.fillText((initial || "?").toUpperCase(), sx + 13, y + 1);
    ctx.textAlign = "left";
    g6FitText(ctx, name, cellW - 34, 13, 900, nun);
    ctx.fillText(name, sx + 32, y + 1);
  });
  y += 15 + 10;

  if (hiddenCount > 0) {
    ctx.fillStyle = sub; ctx.textAlign = "center"; ctx.font = `800 11px ${nun}`;
    ctx.fillText(lz(`前面仲有 ${hiddenCount} 次`, `前面還有 ${hiddenCount} 次`), W / 2, y + 8);
    y += 22;
  }

  const wordOf = (row, id) => row?.entries.find((e) => e.id === id)?.text || "—";

  for (const row of shown) {
    ctx.fillStyle = sub; ctx.textAlign = "left"; ctx.font = `800 11px ${nun}`;
    ctx.fillText(lz(`第 ${row.attempt} 次`, `第 ${row.attempt} 次`), pad, y + rowH / 2);
    players.forEach((p, i) => {
      const c = G6_MEET_COLORS[i % G6_MEET_COLORS.length];
      const cx = pad + labelW + gap + i * (cellW + gap);
      g6RoundRect(ctx, cx, y, cellW, rowH, 12);
      ctx.fillStyle = c.soft; ctx.fill();
      const w = wordOf(row, p.id);
      ctx.fillStyle = w === "—" ? sub : ink; ctx.textAlign = "center";
      g6FitText(ctx, w, cellW - 12, 15, 800, nun);
      ctx.fillText(w, cx + cellW / 2, y + rowH / 2 + 1);
    });
    y += rowH + gap;
  }

  if (finalRow) {
    y += 6;
    ctx.fillStyle = ink; ctx.textAlign = "left"; ctx.font = `900 11px ${nun}`;
    ctx.fillText(lz(`第 ${finalRow.attempt} 次`, `第 ${finalRow.attempt} 次`), pad, y + finalH / 2);
    const group = new Set(r.groupIds || []);
    const merged = new Set(r.mergedIds || []);
    players.forEach((p, i) => {
      const c = G6_MEET_COLORS[i % G6_MEET_COLORS.length];
      const cx = pad + labelW + gap + i * (cellW + gap);
      const inGroup = group.has(p.id);
      if (inGroup && !merged.has(p.id)) {
        g6RoundRect(ctx, cx, y + 4, cellW, finalH, 18);
        ctx.fillStyle = ink; ctx.fill();
      }
      g6RoundRect(ctx, cx, y, cellW, finalH, 18);
      ctx.fillStyle = inGroup ? c.strong : c.soft; ctx.fill();
      if (inGroup) {
        ctx.lineWidth = 3; ctx.strokeStyle = ink;
        ctx.setLineDash(merged.has(p.id) ? [6, 5] : []);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = ink; ctx.textAlign = "center"; ctx.font = `700 11px ${nun}`;
        ctx.fillText("✦", cx + cellW / 2, y + 14);
      }
      const w = wordOf(finalRow, p.id);
      ctx.fillStyle = w === "—" ? sub : ink; ctx.textAlign = "center";
      g6FitText(ctx, w, cellW - 12, inGroup ? 26 : 18, 700, fred);
      ctx.fillText(w, cx + cellW / 2, y + finalH / 2 + (inGroup ? 6 : 1));
    });
    y += finalH + gap;
  }

  if (!history.length) {
    ctx.fillStyle = sub; ctx.textAlign = "center"; ctx.font = `800 13px ${nun}`;
    ctx.fillText(lz("未有紀錄", "沒有紀錄"), W / 2, y + 20);
    y += 40;
  }

  if (mergedNote) {
    y += 8;
    const names = players.filter((p) => r.mergedIds.includes(p.id)).map((p) => p.nickname).join("、");
    ctx.fillStyle = sub; ctx.textAlign = "center";
    const note = lz(`${names} 投票合併 · 意思一樣，都算默契`, `${names} 投票合併 · 意思一樣，也算默契`);
    g6FitText(ctx, note, W - pad * 2, 12, 800, nun);
    ctx.fillText(note, W / 2, y + 8);
    y += 18;
  }

  // 底部：日期同人數
  y += 18;
  ctx.strokeStyle = "rgba(31,39,64,.2)"; ctx.lineWidth = 1; ctx.setLineDash([3, 4]);
  ctx.beginPath(); ctx.moveTo(pad, y); ctx.lineTo(W - pad, y); ctx.stroke(); ctx.setLineDash([]);
  y += 16;
  const d = new Date();
  const date = `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, "0")}.${String(d.getDate()).padStart(2, "0")}`;
  ctx.fillStyle = sub; ctx.font = `800 11px ${nun}`;
  ctx.textAlign = "left";
  ctx.fillText(r.met ? lz(`${(r.syncAt / 1000).toFixed(1)} 秒 Sync 到`, `${(r.syncAt / 1000).toFixed(1)} 秒 Sync`) : lz("下次再試", "下次再試"), pad, y);
  ctx.textAlign = "right";
  ctx.fillText(`${date} · ${players.length} ${lz("人", "人")}`, W - pad, y);

  return canvas.toDataURL("image/png");
}

function renderGame6Meet(game) {
  const t = g6T();
  const key = `g6-meet-${(game.history || []).length}-${game.meetResult?.met ? 1 : 0}`;
  if (S.g6Key === key && $("#gamePanel .g6-meet")) return;
  S.g6Key = key;
  const isHost = S.room.hostId === S.playerId;
  clearInterval(S.timer);

  $("#gamePanel").innerHTML = `
    <div class="g6-meet">
      <div class="eyebrow">GAME OVER · ${esc(lz("相遇模式", "相遇模式"))}${game.endedEarly ? ` · ${esc(t.endedEarly)}` : ""}</div>
      <h2 class="g6-mid">${esc(g6MeetTitle(game))}</h2>
      <div class="g6-meet-img">
        <div class="g6-meet-loading">${esc(lz("生成緊結果圖……", "正在產生結果圖……"))}</div>
      </div>
      <p class="g6-sub g6-meet-hint">${esc(lz("手機長按張圖就可以儲存", "手機長按圖片即可儲存"))}</p>
      <div class="g6-end-actions">
        <a class="btn btn-dark g6-meet-dl hidden" download="sync-meet.png">${esc(lz("下載圖片", "下載圖片"))}</a>
        ${isHost ? `<button type="button" class="btn btn-yellow" onclick="g6Restart()">${esc(t.again)}</button>` : `<p class="g6-sub">${esc(t.waitHost)}</p>`}
        <button type="button" class="btn btn-outline" onclick="leaveRoom()">${esc(t.lobby)}</button>
      </div>
      ${
        (game.history || []).length
          ? `<details class="g6-log">
              <summary class="g6-chart-head g6-log-head">
                <strong>${esc(t.logTitle)}</strong>
                <small>${esc(lz(`全部 ${(game.history || []).length} 次`, `全部 ${(game.history || []).length} 次`))}</small>
              </summary>
              ${g6HistoryHtml(game, { chronological: true, title: t.roundRecord, cls: "g6-record" })}
            </details>`
          : ""
      }
    </div>
  `;

  const totalRows = (game.history || []).length;
  const needsLong = totalRows > G6_MEET_ROWS;
  Promise.all([g6MeetImage(game), needsLong ? g6MeetImage(game, { full: true }) : null]).then(([url, fullUrl]) => {
    const box = $("#gamePanel .g6-meet-img");
    if (!box || S.g6Key !== key) return;
    const saveUrl = fullUrl || url;
    // 網頁顯示精簡版；上面疊一張透明嘅長圖，長按儲存到嘅係齊晒全部次數嘅長圖。
    box.innerHTML = fullUrl
      ? `<div class="g6-meet-stack">
          <img class="g6-meet-picture" src="${url}" alt="" aria-hidden="true">
          <img class="g6-meet-save" src="${fullUrl}" alt="${esc(g6MeetTitle(game))}">
        </div>`
      : `<img class="g6-meet-picture" src="${url}" alt="${esc(g6MeetTitle(game))}">`;
    const hint = $("#gamePanel .g6-meet-hint");
    if (hint && fullUrl) {
      hint.textContent = lz(`手機長按張圖儲存：會存到齊晒 ${totalRows} 次嘅長圖`, `手機長按圖片儲存：會存到包含全部 ${totalRows} 次的長圖`);
    }
    const dl = $("#gamePanel .g6-meet-dl");
    if (dl) {
      dl.href = saveUrl;
      dl.download = `sync-meet-${S.room?.code || ""}.png`;
      dl.classList.remove("hidden");
    }
  }).catch(() => {
    const box = $("#gamePanel .g6-meet-img");
    if (box) box.innerHTML = `<div class="g6-meet-loading">${esc(lz("生成唔到圖片", "無法產生圖片"))}</div>`;
  });
}


/* =========================
   Price King 估價王（game10）
   香港限定、淨係廣東話。流程：intro（回合轉場／第 N 題）→ answer → reveal（5 秒自動下一題）→ gameover
========================= */

const G10_TYPE_META = {
  guess:  { name: "估價",     hint: "估得越近分越高",         desc: ["估吓呢樣嘢幾錢", "越接近真實價錢，分越高"], verb: "落價" },
  nobust: { name: "唔准爆",   hint: "估高過真價就冇分",       desc: ["估價，但唔可以估高過真價", "估高咗就冇分"], verb: "落價" },
  pick:   { name: "邊個貴啲", hint: "答得越快越多分",         desc: ["兩樣嘢，揀邊樣貴啲", "答得越快，分越高"], verb: "已揀" },
  sort:   { name: "排排坐",   hint: "拖住嚟排",               desc: ["四件嘢由平到貴排好佢", "排啱越多個位，分越高"], verb: "已交" },
  cart:   { name: "夠唔夠錢", hint: "總數最接近又唔超過就贏", desc: ["喺預算之內揀貨", "總數越接近預算分越高，超出就冇分"], verb: "已埋單" }
};
const G10_TYPE_ORDER = ["guess", "nobust", "pick", "sort", "cart"];
const G10_PACE_SEC = {
  fast: { guess: 15, nobust: 15, pick: 8, sort: 20, cart: 30 },
  std: { guess: 20, nobust: 20, pick: 10, sort: 30, cart: 45 },
  slow: { guess: 30, nobust: 30, pick: 15, sort: 45, cart: 60 }
};
const G10_PACE_NAME = { fast: "快", std: "標準", slow: "慢" };
const G10_ROUND_WORDS = ["一", "二", "三", "四", "五", "六"];
const G10_TITLE_META = {
  king: { name: "師奶之王", sub: "總分最高" },
  thrifty: { name: "精打細算", sub: "唔准爆一次都冇爆" },
  rich: { name: "離地", sub: "成日估貴咗" },
  retro: { name: "活喺 90 年代", sub: "成日估平咗" }
};

const g10Money = (n) => "$" + Math.round(Number(n) || 0).toLocaleString("en-US");
const g10Nick = (id) => {
  if (id === S.playerId) return "你";
  return S.room?.players?.find((p) => p.id === id)?.nickname || "玩家";
};
// 大數目加中文單位提示：$1,200,000 → 120 萬
// 價格尺用嘅短格式：$4,830,000 → $483萬
function g10Short(n) {
  n = Math.round(Number(n) || 0);
  if (n >= 100000000) return `$${+(n / 100000000).toFixed(n >= 1000000000 ? 0 : 1)}億`;
  if (n >= 100000) return `$${+(n / 10000).toPrecision(3)}萬`;
  return "$" + n.toLocaleString("en-US");
}
function g10Wan(n) {
  n = Number(n) || 0;
  if (n >= 100000000) return `${+(n / 100000000).toFixed(2)} 億`;
  if (n >= 10000) return `${+(n / 10000).toFixed(n >= 1000000 ? 0 : 1)} 萬`;
  return "";
}

// 送出答案：防止連撳；伺服器拒絕時 2.5 秒後可以再試
function g10Send(value) {
  if (S.g10Sending) return false;
  S.g10Sending = true;
  clearTimeout(S.g10SendTimer);
  S.g10SendTimer = setTimeout(() => { S.g10Sending = false; }, 2500);
  send({ type: "g10:answer", value });
  return true;
}

/* ---------- 開房設定 ---------- */
S.g10Count = 15;
S.g10Types = [...G10_TYPE_ORDER];
S.g10Pace = "std";

function g10EstimateMin(count, types, pace) {
  const sec = G10_PACE_SEC[pace] || G10_PACE_SEC.std;
  const list = types.length ? types : G10_TYPE_ORDER;
  const avg = list.reduce((a, t) => a + sec[t], 0) / list.length;
  // 作答時間通常唔會用盡；加埋揭曉 5 秒、題與題之間約 1.5 秒、每回合轉場約 3 秒
  const total = count * (avg * 0.8 + 6.5) + list.length * 3 + 5;
  return Math.max(1, Math.round(total / 60));
}

function renderG10Settings() {
  document.querySelectorAll("#g10TypeBox .g10-type-chip").forEach((chip) => {
    chip.classList.toggle("active", S.g10Types.includes(chip.dataset.type));
  });
  const sec = G10_PACE_SEC[S.g10Pace] || G10_PACE_SEC.std;
  const grid = $("#g10PaceGrid");
  if (grid) {
    const rows = [
      { types: ["guess", "nobust"], label: "估價 / 唔准爆", s: sec.guess },
      { types: ["pick"], label: "邊個貴啲", s: sec.pick },
      { types: ["sort"], label: "排排坐", s: sec.sort },
      { types: ["cart"], label: "夠唔夠錢", s: sec.cart }
    ];
    grid.innerHTML = rows.map((r) => `
      <div class="g10-pace-cell ${r.types.some((t) => S.g10Types.includes(t)) ? "" : "off"}">
        <b>${r.s} 秒</b><span>${esc(r.label)}</span>
      </div>
    `).join("");
  }
  const ex = $("#g10TypeNote");
  if (ex) {
    const off = G10_TYPE_ORDER.filter((t) => !S.g10Types.includes(t));
    ex.textContent = off.length
      ? `閂咗「${off.map((t) => G10_TYPE_META[t].name).join("」「")}」，其餘 ${S.g10Types.length} 種平均分 ${S.g10Count} 題。`
      : `五種題型平均分 ${S.g10Count} 題，每種題型一個回合。`;
  }
  const box = $("#g10Preview");
  if (box) {
    box.innerHTML = `${S.g10Count} 題 · 大約 ${g10EstimateMin(S.g10Count, S.g10Types, S.g10Pace)} 分鐘<small>包括揭曉同轉場</small>`;
  }
}

bindChips("#g10CountBox", ".g10-count-chip", (chip) => { S.g10Count = Number(chip.dataset.count) || 15; renderG10Settings(); });
bindChips("#g10PaceBox", ".g10-pace-chip", (chip) => { S.g10Pace = chip.dataset.pace || "std"; renderG10Settings(); });
$("#g10TypeBox")?.addEventListener("click", (event) => {
  const chip = event.target.closest(".g10-type-chip");
  if (!chip) return;
  const t = chip.dataset.type;
  if (S.g10Types.includes(t)) {
    if (S.g10Types.length <= 1) { flash("最少要留一種題型"); return; }
    S.g10Types = S.g10Types.filter((x) => x !== t);
  } else {
    S.g10Types = G10_TYPE_ORDER.filter((x) => x === t || S.g10Types.includes(x));
  }
  renderG10Settings();
});
renderG10Settings();

// 香港限定：首頁地區揀「台灣」時，大廳唔顯示估價王（用房號入房照樣得）
function g10ApplyRegion() {
  const hide = S.region === "tw";
  document.querySelectorAll("[data-region-only]").forEach((el) => {
    el.classList.toggle("hidden", !el.dataset.regionOnly.split(",").includes(S.region || "hk"));
  });
  const shown = gamesForRegion();
  Object.keys(REGION_ONLY_GAMES).forEach((g) => {
    const opt = document.querySelector(`#gameSelect option[value="${g}"]`);
    if (opt) { opt.hidden = !shown.includes(g); opt.disabled = !shown.includes(g); }
  });
  if (!shown.includes(S.selectedGame)) {
    S.selectedGame = "game1";
    const select = $("#gameSelect");
    if (select) select.value = "game1";
    if (typeof renderCategories === "function") renderCategories();
    if (typeof renderRoomVisual === "function") renderRoomVisual();
  }
}

function g10LobbyHtml(room) {
  const st = room.g10Settings;
  const n = room.players.filter((p) => p.connected).length;
  const types = (st.types || G10_TYPE_ORDER).map((t) => G10_TYPE_META[t]?.name).filter(Boolean);
  return `
    <p class="notice" style="margin:10px 0 0">${st.count} 題 · 節奏${esc(G10_PACE_NAME[st.pace] || "標準")} · 香港限定</p>
    <div class="g9-lobby">
      <strong>${esc(types.join("、"))}</strong>
      <small>${n} / ${st.maxPlayers || 8} 人 · 大約 ${g10EstimateMin(st.count, st.types || [], st.pace)} 分鐘</small>
    </div>
  `;
}

/* ---------- 遊戲畫面 ---------- */

function g10Stripe() {
  return `<div class="g10-stripe" aria-hidden="true"></div>`;
}

function g10Head(game, right) {
  const meta = G10_TYPE_META[game.type] || {};
  return `
    ${g10Stripe()}
    <div class="g10-top">
      <div class="g10-brand"><span>PRICE KING</span><b>估價王</b></div>
      ${right || ""}
    </div>
    <div class="g10-chips">
      <span class="g10-qno">第 ${(game.qIndex || 0) + 1} / ${game.total || 0} 題</span>
      ${meta.name ? `<span class="g10-type">${esc(meta.name)}</span>` : ""}
      ${right && right.includes("g10-timer") && meta.hint ? `<span class="g10-hint">${esc(meta.hint)}</span>` : ""}
    </div>
  `;
}

function g10TimerHtml() {
  return `<div class="g10-timer"><div id="g10Time" class="timer"></div><small>秒</small></div>`;
}

function g10ItemCard(item, opts = {}) {
  return `
    <div class="g10-menu ${opts.cls || ""}">
      <div class="g10-menu-in">
        <span class="g10-stamp">${esc(item.category || "")}</span>
        <b class="g10-item-title">${esc(item.title)}</b>
        ${item.sub ? `<span class="g10-item-sub">${esc(item.sub)}</span>` : ""}
      </div>
    </div>
  `;
}

function g10LockLine(game) {
  const meta = G10_TYPE_META[game.type] || {};
  const n = (game.lockedIds || []).length;
  const all = (game.answerIds || []).length;
  return `<span id="g10LockCount">${esc(meta.verb || "已作答")} ${n} / ${all}</span>`;
}

function g10Foot(game) {
  const ids = game.answerIds || [];
  const locked = game.lockedIds || [];
  return `
    <div class="g10-foot">
      <div class="g10-avatars" id="g10Avatars">
        ${ids.map((id) => `<span class="${locked.includes(id) ? "on" : ""}" title="${esc(g10Nick(id))}">${esc(g10Nick(id).slice(0, 1))}</span>`).join("")}
      </div>
      ${g10LockLine(game)}
    </div>
  `;
}

function g10UpdateLocks(game) {
  const el = $("#g10LockCount");
  if (el) el.outerHTML = g10LockLine(game);
  const av = $("#g10Avatars");
  if (av) {
    const locked = game.lockedIds || [];
    const ids = game.answerIds || [];
    [...av.children].forEach((span, i) => span.classList.toggle("on", locked.includes(ids[i])));
  }
}

function renderGame10(game) {
  const me = S.playerId;
  const myLocked = game.myAnswer !== null && game.myAnswer !== undefined;
  const key = JSON.stringify([
    game.phase, game.qIndex, myLocked, game.paused,
    game.phase === "gameover" ? (game.ranking || []).map((p) => p.id + ":" + p.score).join() : "",
    game.phase === "reveal" ? game.endsAt : ""
  ]);
  if (S.g10Key === key && $("#gamePanel .g10-root")) {
    if (game.phase === "answer") g10UpdateLocks(game);
    return;
  }
  const qKey = `${S.room?.code}:${game.qIndex}:${game.phase === "answer" ? game.question?.items?.map((x) => x.id).join() : ""}`;
  if (game.phase === "answer" && S.g10DraftKey !== qKey) {
    S.g10DraftKey = qKey;
    S.g10Input = "";
    S.g10Order = (game.question?.items || []).map((_, i) => i);
    S.g10Picks = [];
    S.g10Sending = false;
  }
  S.g10Key = key;
  clearInterval(S.g10Tick);

  if (game.phase === "gameover") return renderGame10Gameover(game);
  if (game.phase === "intro") return renderGame10Intro(game);
  if (game.phase === "reveal") return renderGame10Reveal(game);
  if (game.phase === "answer") {
    const canAnswer = (game.answerIds || []).includes(me) && !myLocked;
    if (!canAnswer) return renderGame10Waiting(game);
    if (game.type === "guess" || game.type === "nobust") return renderGame10Guess(game);
    if (game.type === "pick") return renderGame10Pick(game);
    if (game.type === "sort") return renderGame10Sort(game);
    if (game.type === "cart") return renderGame10Cart(game);
  }
}

function g10Countdown(el, endsAt) {
  if (!el || !endsAt) return;
  const tick = () => {
    const s = Math.max(0, Math.ceil((endsAt - Date.now()) / 1000));
    el.textContent = String(s);
  };
  tick();
  S.g10Tick = setInterval(tick, 200);
}

/* ---- 轉場 ---- */
function renderGame10Intro(game) {
  const meta = G10_TYPE_META[game.type] || {};
  const firstOfRound = game.roundPos === 1;
  if (!firstOfRound) {
    $("#gamePanel").innerHTML = `
      <div class="g10-root g10-intro g10-intro-short">
        ${g10Stripe()}
        <div class="g10-intro-body">
          <span class="g10-intro-round">${esc(meta.name || "")} · ${game.roundPos} / ${game.roundSize}</span>
          <div class="g10-menu g10-intro-card"><div class="g10-menu-in">
            <b class="g10-intro-name">第 ${(game.qIndex || 0) + 1} 題</b>
            <span class="g10-intro-desc">準備…</span>
          </div></div>
        </div>
      </div>
    `;
    return;
  }
  const rounds = game.rounds || 1;
  const boxes = game.type === "sort" ? `
    <div class="g10-intro-boxes" aria-hidden="true">${[1, 2, 3, 4].map((n) => `<span class="${n === 4 ? "on" : ""}">${n}</span>`).join("")}</div>` : "";
  $("#gamePanel").innerHTML = `
    <div class="g10-root g10-intro">
      ${g10Stripe()}
      <div class="g10-intro-body">
        <div class="g10-intro-bars" aria-label="第 ${game.round} 回合，共 ${rounds} 回合">
          ${Array.from({ length: rounds }, (_, i) => `<span class="${i + 1 < game.round ? "done" : i + 1 === game.round ? "now" : ""}"></span>`).join("")}
        </div>
        <span class="g10-intro-round">第${G10_ROUND_WORDS[game.round - 1] || game.round}回合</span>
        <div class="g10-menu g10-intro-card"><div class="g10-menu-in">
          ${boxes}
          <b class="g10-intro-name">${esc(meta.name || "")}</b>
          <span class="g10-intro-desc">${(meta.desc || []).map(esc).join("<br>")}</span>
          <span class="g10-intro-meta">本回合 ${game.roundSize} 題 · 每題 ${Math.round((game.roundMs || 0) / 1000)} 秒</span>
        </div></div>
        <div class="g10-intro-count"><b id="g10IntroCount"></b><small>準備開始</small></div>
      </div>
      <div class="g10-stripe g10-stripe-bottom" aria-hidden="true"></div>
    </div>
  `;
  g10Countdown($("#g10IntroCount"), game.endsAt);
}

/* ---- 估價／唔准爆：自製鍵盤 ---- */
function g10InputHtml() {
  const v = S.g10Input || "";
  const n = Number(v || 0);
  return `
    <span class="g10-dollar">$</span>
    <span class="g10-val ${v ? "" : "empty"}">${v ? n.toLocaleString("en-US") : "0"}</span>
    <span class="g10-caret" aria-hidden="true"></span>
    ${g10Wan(n) ? `<small class="g10-wan">${esc(g10Wan(n))}</small>` : ""}
  `;
}

function renderGame10Guess(game) {
  const q = game.question;
  const item = q.items[0];
  const keys = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "萬", "0", "del"];
  $("#gamePanel").innerHTML = `
    <div class="g10-root">
      ${g10Head(game, g10TimerHtml())}
      ${g10ItemCard(item)}
      <div class="g10-input-row">
        <span>你估</span>
        <div class="g10-input" id="g10Input" aria-live="polite">${g10InputHtml()}</div>
      </div>
      <div class="g10-keypad">
        ${keys.map((k) => k === "del"
          ? `<button type="button" class="alt" aria-label="刪除" onclick="g10Key('del')"><svg width="26" height="20" viewBox="0 0 26 20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 2 H24 V18 H8 L1 10 Z"></path><path d="M12 6 L19 14 M19 6 L12 14"></path></svg></button>`
          : `<button type="button" class="${k === "萬" ? "alt wan" : ""}" onclick="g10Key('${k}')">${k}</button>`).join("")}
      </div>
      <button type="button" class="g10-cta" id="g10Submit" onclick="g10SubmitGuess()">落價</button>
      ${g10Foot(game)}
    </div>
  `;
  startTimer($("#g10Time"), game.endsAt);
}

window.g10Key = (k) => {
  let v = S.g10Input || "";
  if (k === "del") v = v.slice(0, -1);
  else if (k === "萬") { if (v && v.length <= 7) v += "0000"; }
  else if (/^\d$/.test(k)) {
    if (v === "0") v = "";
    if (v.length < 11) v += k;
  }
  S.g10Input = v;
  const box = $("#g10Input");
  if (box) box.innerHTML = g10InputHtml();
};

window.g10SubmitGuess = () => {
  const v = S.g10Input || "";
  if (!v) { flash("未入價錢"); return; }
  g10Send(Number(v));
};

// 電腦鍵盤都可以入價
document.addEventListener("keydown", (event) => {
  if (S.room?.game !== "game10" || !$("#g10Input")) return;
  if (event.target?.closest?.("input, textarea")) return;
  if (/^\d$/.test(event.key)) { window.g10Key(event.key); event.preventDefault(); }
  else if (event.key === "Backspace") { window.g10Key("del"); event.preventDefault(); }
  else if (event.key === "Enter") { window.g10SubmitGuess(); event.preventDefault(); }
});

/* ---- 邊個貴啲 ---- */
function renderGame10Pick(game) {
  const [a, b] = game.question.items;
  const card = (item, i) => `
    <button type="button" class="g10-pick" onclick="g10Pick(${i})">
      <span class="g10-pick-tag">${i ? "B" : "A"}</span>
      <span class="g10-pick-text">
        <b>${esc(item.title)}</b>
        ${item.sub ? `<small>${esc(item.sub)}</small>` : ""}
      </span>
      <span class="g10-pick-cat">${esc(item.category || "")}</span>
    </button>
  `;
  const left = Math.max(0, (game.endsAt || 0) - Date.now());
  const frac = game.answerMs ? Math.min(1, left / game.answerMs) : 1;
  $("#gamePanel").innerHTML = `
    <div class="g10-root">
      ${g10Head(game, g10TimerHtml())}
      <h3 class="g10-ask">邊個貴啲？</h3>
      <div class="g10-picks">
        ${card(a, 0)}
        <span class="g10-or">定係</span>
        ${card(b, 1)}
      </div>
      <div class="g10-speed">
        <div><span>答啱即刻得 100 分</span><span>最後一秒 50 分</span></div>
        <div class="g10-bar"><i id="g10SpeedBar" style="width:${(50 + 50 * frac).toFixed(1)}%"></i></div>
      </div>
      ${g10Foot(game)}
    </div>
  `;
  startTimer($("#g10Time"), game.endsAt);
  const bar = $("#g10SpeedBar");
  if (bar && left > 0) {
    requestAnimationFrame(() => requestAnimationFrame(() => {
      bar.style.transition = `width ${left}ms linear`;
      bar.style.width = "50%";
    }));
  }
}

window.g10Pick = (i) => {
  if (!g10Send(i)) return;
  document.querySelectorAll(".g10-pick").forEach((el, k) => el.classList.toggle("chosen", k === i));
};

/* ---- 排排坐 ---- */
function g10SortListHtml(items) {
  return S.g10Order.map((idx, pos) => {
    const item = items[idx];
    return `
      <div class="g10-sort-card" data-idx="${idx}">
        <span class="g10-sort-no">${pos + 1}</span>
        <span class="g10-sort-text"><b>${esc(item.title)}</b>${item.sub ? `<small>${esc(item.sub)}</small>` : ""}</span>
        <span class="g10-sort-btns">
          <button type="button" aria-label="向上" onclick="g10Move(${pos},-1)" ${pos === 0 ? "disabled" : ""}>▲</button>
          <button type="button" aria-label="向下" onclick="g10Move(${pos},1)" ${pos === S.g10Order.length - 1 ? "disabled" : ""}>▼</button>
        </span>
        <svg class="g10-grip" width="18" height="22" viewBox="0 0 18 22" aria-hidden="true"><g fill="currentColor"><circle cx="5" cy="4" r="2"/><circle cx="13" cy="4" r="2"/><circle cx="5" cy="11" r="2"/><circle cx="13" cy="11" r="2"/><circle cx="5" cy="18" r="2"/><circle cx="13" cy="18" r="2"/></g></svg>
      </div>
    `;
  }).join("");
}

function renderGame10Sort(game) {
  const items = game.question.items;
  $("#gamePanel").innerHTML = `
    <div class="g10-root">
      ${g10Head(game, g10TimerHtml())}
      <div class="g10-sort">
        <div class="g10-sort-axis" aria-hidden="true"><b>最平</b><i></i><b class="hi">最貴</b></div>
        <div class="g10-sort-list" id="g10SortList">${g10SortListHtml(items)}</div>
      </div>
      <p class="g10-note">每排啱一個位 +20 分，四個全啱額外 +20。</p>
      <button type="button" class="g10-cta" onclick="g10SubmitSort()">排好喇</button>
      ${g10Foot(game)}
    </div>
  `;
  startTimer($("#g10Time"), game.endsAt);
  g10BindSortDrag(items);
}

function g10RedrawSort() {
  const list = $("#g10SortList");
  const items = S.room?.gameState?.question?.items;
  if (!list || !items) return;
  list.innerHTML = g10SortListHtml(items);
  g10BindSortDrag(items);
}

window.g10Move = (pos, dir) => {
  const to = pos + dir;
  if (to < 0 || to >= S.g10Order.length) return;
  const o = S.g10Order;
  [o[pos], o[to]] = [o[to], o[pos]];
  g10RedrawSort();
};

// 拖拉排序：撳住卡片上下拖，放手時插入新位置
function g10BindSortDrag() {
  const list = $("#g10SortList");
  if (!list) return;
  list.querySelectorAll(".g10-sort-card").forEach((card) => {
    card.addEventListener("pointerdown", (event) => {
      if (event.target.closest("button")) return;
      const cards = [...list.querySelectorAll(".g10-sort-card")];
      const from = cards.indexOf(card);
      const rects = cards.map((c) => c.getBoundingClientRect());
      const slot = rects.length > 1 ? rects[1].top - rects[0].top : rects[0].height + 10;
      const startY = event.clientY;
      let to = from;
      card.setPointerCapture(event.pointerId);
      card.classList.add("dragging");
      const move = (e) => {
        const dy = e.clientY - startY;
        card.style.transform = `translateY(${dy}px) rotate(-2deg)`;
        to = Math.max(0, Math.min(cards.length - 1, from + Math.round(dy / slot)));
        cards.forEach((c, i) => {
          if (c === card) return;
          let shift = 0;
          if (from < to && i > from && i <= to) shift = -slot;
          if (from > to && i < from && i >= to) shift = slot;
          c.style.transform = shift ? `translateY(${shift}px)` : "";
        });
      };
      const up = () => {
        card.removeEventListener("pointermove", move);
        card.removeEventListener("pointerup", up);
        card.removeEventListener("pointercancel", up);
        if (to !== from) {
          const [x] = S.g10Order.splice(from, 1);
          S.g10Order.splice(to, 0, x);
        }
        g10RedrawSort();
      };
      card.addEventListener("pointermove", move);
      card.addEventListener("pointerup", up);
      card.addEventListener("pointercancel", up);
    });
  });
}

window.g10SubmitSort = () => {
  g10Send([...S.g10Order]);
};

/* ---- 夠唔夠錢 ---- */
function g10BagHtml() {
  const n = (S.g10Picks || []).length;
  return `
    <div class="g10-bag-icon" aria-hidden="true"><i></i><b></b></div>
    <div class="g10-bag-text"><b>膠袋入面 ${n} 件</b><small>埋單先知總數幾多</small></div>
  `;
}

function renderGame10Cart(game) {
  const q = game.question;
  $("#gamePanel").innerHTML = `
    <div class="g10-root">
      ${g10Head(game, g10TimerHtml())}
      <div class="g10-menu g10-budget"><div class="g10-menu-in">
        <div><small>${esc(q.title || "")}預算</small><b>${g10Money(q.budget)}</b></div>
        <span>揀幾多件都得<br>總數最接近又唔超過就贏</span>
      </div></div>
      <div class="g10-cart-grid">
        ${q.items.map((item, i) => `
          <button type="button" class="g10-cart-item ${S.g10Picks.includes(i) ? "on" : ""}" aria-pressed="${S.g10Picks.includes(i)}" onclick="g10Toggle(${i})">
            <span class="g10-check" aria-hidden="true">✓</span>
            <b>${esc(item.title)}</b>
            ${item.sub ? `<small>${esc(item.sub)}</small>` : ""}
          </button>
        `).join("")}
      </div>
      <div class="g10-bag" id="g10Bag">${g10BagHtml()}</div>
      <button type="button" class="g10-cta" onclick="g10SubmitCart()">埋單</button>
      ${g10Foot(game)}
    </div>
  `;
  startTimer($("#g10Time"), game.endsAt);
}

window.g10Toggle = (i) => {
  const set = S.g10Picks || (S.g10Picks = []);
  const k = set.indexOf(i);
  if (k >= 0) set.splice(k, 1); else set.push(i);
  document.querySelectorAll(".g10-cart-item").forEach((el, j) => {
    el.classList.toggle("on", set.includes(j));
    el.setAttribute("aria-pressed", set.includes(j) ? "true" : "false");
  });
  const bag = $("#g10Bag");
  if (bag) bag.innerHTML = g10BagHtml();
};

window.g10SubmitCart = () => {
  g10Send([...(S.g10Picks || [])]);
};

/* ---- 等其他人 ---- */
function g10MyAnswerText(game) {
  const v = game.myAnswer;
  const items = game.question?.items || [];
  if (v === null || v === undefined) return "";
  if (game.type === "guess" || game.type === "nobust") return g10Money(v);
  if (game.type === "pick") return items[v]?.title || "";
  if (game.type === "sort") return v.map((i) => items[i]?.title).join(" → ");
  if (game.type === "cart") return v.length ? v.map((i) => items[i]?.title).join("、") : "乜都冇揀";
  return "";
}

function renderGame10Waiting(game) {
  const mine = game.myAnswer !== null && game.myAnswer !== undefined;
  const q = game.question;
  $("#gamePanel").innerHTML = `
    <div class="g10-root">
      ${g10Head(game, g10TimerHtml())}
      ${q.type === "cart"
        ? `<div class="g10-menu g10-budget"><div class="g10-menu-in"><div><small>${esc(q.title || "")}預算</small><b>${g10Money(q.budget)}</b></div><span>${q.items.length} 件貨</span></div></div>`
        : q.items.length === 1 ? g10ItemCard(q.items[0]) : `<div class="g10-mini-list">${q.items.map((x) => `<span>${esc(x.title)}</span>`).join("")}</div>`}
      <div class="g10-wait">
        <b>${mine ? esc(G10_TYPE_META[game.type]?.verb || "已作答") : "呢題你睇住先"}</b>
        ${mine ? `<span>${esc(g10MyAnswerText(game))}</span>` : ""}
        <small>等緊其他人…</small>
      </div>
      ${g10Foot(game)}
    </div>
  `;
  startTimer($("#g10Time"), game.endsAt);
}

/* ---- 揭曉 ---- */
function g10RevealFoot(game) {
  const isHost = S.room.hostId === S.playerId;
  const last = (game.qIndex || 0) + 1 >= (game.total || 0);
  const label = last ? "準備結算" : "下一題";
  return `
    <div class="g10-next">
      <div class="g10-next-info">
        <span id="g10NextText">${game.paused ? "房主暫停咗" : `${label} <b id="g10NextSec"></b> 秒後開始`}</span>
        <div class="g10-bar red"><i id="g10NextBar" style="width:${game.paused ? 100 : 0}%"></i></div>
      </div>
      ${isHost ? `
        <button type="button" class="g10-small" onclick="send({type:'g10:pause'})">${game.paused ? "繼續" : "暫停"}</button>
        <button type="button" class="g10-small solid" onclick="send({type:'g10:next'})">${last ? "結算" : "下一題"}</button>
      ` : ""}
    </div>
  `;
}

function g10StartRevealTimer(game) {
  if (game.paused || !game.endsAt) return;
  const total = Math.max(1000, game.endsAt - Date.now());
  const sec = $("#g10NextSec"), bar = $("#g10NextBar");
  const tick = () => {
    const left = Math.max(0, game.endsAt - Date.now());
    if (sec) sec.textContent = String(Math.ceil(left / 1000));
    if (bar) bar.style.width = `${(100 * (1 - left / total)).toFixed(1)}%`;
  };
  tick();
  S.g10Tick = setInterval(tick, 100);
}

function g10ScoreRows(game, rowsHtml) {
  return `<div class="g10-rows">${rowsHtml}</div>`;
}

function g10Row({ id, text, pts, cls = "" }) {
  const mine = id === S.playerId;
  return `<div class="g10-row ${mine ? "me" : ""} ${cls}"><span>${text}</span><b>+${pts}</b></div>`;
}

function g10MissingRows(r) {
  return (r.missing || []).map((id) => g10Row({ id, text: `${esc(g10Nick(id))} · 冇作答`, pts: 0, cls: "dim" })).join("");
}

function g10Ruler(r) {
  const price = r.price;
  const rows = r.rows || [];
  const vals = rows.map((x) => x.value).concat(price);
  let lo = Math.min(...vals), hi = Math.max(...vals);
  if (lo === hi) { lo = Math.max(0, lo * 0.5); hi = hi * 1.5 || 10; }
  const useLog = lo > 0 && hi / lo > 8;
  const f = (v) => useLog ? Math.log10(Math.max(v, lo)) : v;
  const span = f(hi) - f(lo) || 1;
  const pos = (v) => Math.max(0, Math.min(100, (100 * (f(v) - f(lo))) / span));
  const pricePos = pos(price);
  const bust = r.type === "nobust";
  // 標籤避免重疊：同一邊太近就推到下一層
  const placed = { up: [], down: [] };
  const marks = rows.map((x) => {
    const over = x.value > price;
    const side = over ? "down" : "up";
    const p = pos(x.value);
    // 貼邊嘅標籤向內對齊，費事出界；按標籤闊度計佔用範圍，重疊就推上／落一層
    const edge = p < 18 ? "edge-l" : p > 82 ? "edge-r" : "";
    const w = 34;
    const a = edge === "edge-l" ? p : edge === "edge-r" ? p - w : p - w / 2;
    const ext = [a - 2, a + w + 2];
    let lvl = 0;
    while (lvl < 3 && placed[side].some((q) => q.lvl === lvl && q.ext[0] < ext[1] && ext[0] < q.ext[1])) lvl += 1;
    placed[side].push({ ext, lvl });
    return { ...x, over, side, p, lvl, edge };
  });
  return `
    <div class="g10-ruler-box">
      <div class="g10-ruler-head">
        <b>全場估價</b>
        <span><i class="dot"></i>估平咗<i class="sq"></i>${bust ? "爆咗" : "估貴咗"}</span>
      </div>
      <div class="g10-ruler">
        <div class="g10-ruler-line"></div>
        <div class="g10-ruler-fill" style="width:${pricePos}%"></div>
        <div class="g10-ruler-price" style="left:${pricePos}%"><span>${g10Money(price)}</span></div>
        <span class="g10-ruler-tick l" style="left:0">${g10Short(lo)}</span>
        <span class="g10-ruler-tick r" style="left:100%">${g10Short(hi)}</span>
        ${marks.map((m) => `
          <div class="g10-mark ${m.side} lvl${m.lvl} ${m.edge} ${m.id === S.playerId ? "me" : ""} ${m.over ? "over" : ""}" style="left:${m.p}%">
            <span>${esc(g10Nick(m.id).slice(0, 4))} ${g10Short(m.value)}${m.bust ? " · 爆" : ""}</span>
          </div>
        `).join("")}
      </div>
    </div>
  `;
}

function renderGame10Reveal(game) {
  const r = game.result || {};
  const q = game.question || {};
  let body = "";

  if (r.type === "guess" || r.type === "nobust") {
    const item = r.items?.[0] || {};
    const rows = (r.rows || []).map((x) => {
      if (x.bust) return g10Row({ id: x.id, text: `${esc(g10Nick(x.id))} · ${g10Money(x.value)} · 爆咗`, pts: 0, cls: "bust" });
      return g10Row({
        id: x.id,
        text: `${esc(g10Nick(x.id))} · ${g10Money(x.value)} · 差 ${x.pct}%${x.bonus ? " · 最近" : ""}`,
        pts: x.points + (x.bonus || 0),
        cls: x.id === S.playerId ? "solid" : ""
      });
    }).join("");
    body = `
      <div class="g10-menu g10-price"><div class="g10-menu-in">
        <div>
          <span class="g10-price-item">${esc(item.title || "")}</span>
          <span class="g10-price-label">真實價錢</span>
          <b class="g10-price-num ${String(item.price || 0).length > 7 ? "long" : String(item.price || 0).length > 5 ? "mid" : ""}" id="g10PriceNum" data-to="${item.price || 0}">${g10Money(item.price)}</b>
          ${g10Wan(item.price) ? `<small class="g10-price-wan">${esc(g10Wan(item.price))}</small>` : ""}
        </div>
        ${item.year ? `<span class="g10-year">${item.year} 年<br>參考價</span>` : ""}
      </div></div>
      ${(r.rows || []).length ? g10Ruler(r) : ""}
      ${g10ScoreRows(game, rows + g10MissingRows(r))}
      ${item.source ? `<p class="g10-source">資料來源：${esc(item.source)}</p>` : ""}
    `;
  } else if (r.type === "pick") {
    const mine = (r.rows || []).find((x) => x.id === S.playerId);
    body = `
      <h3 class="g10-ask">邊個貴啲？</h3>
      <div class="g10-picks done">
        ${r.items.map((item, i) => `
          <div class="g10-pick ${i === r.correct ? "win" : "lose"} ${mine && mine.choice === i ? "chosen" : ""}">
            <span class="g10-pick-tag">${i ? "B" : "A"}</span>
            <span class="g10-pick-text"><b>${esc(item.title)}</b><small>${item.year} 年參考價</small></span>
            <span class="g10-pick-price">${g10Money(item.price)}</span>
            ${i === r.correct ? `<span class="g10-win-stamp">貴啲</span>` : ""}
          </div>
          ${i === 0 ? `<span class="g10-or">定係</span>` : ""}
        `).join("")}
      </div>
      ${g10ScoreRows(game, (r.rows || []).map((x) => g10Row({
        id: x.id,
        text: `${esc(g10Nick(x.id))} · ${x.correct ? `答啱 · ${(x.ms / 1000).toFixed(1)} 秒` : "答錯"}`,
        pts: x.points,
        cls: x.correct ? (x.id === S.playerId ? "solid" : "") : "bust"
      })).join("") + g10MissingRows(r))}
    `;
  } else if (r.type === "sort") {
    const mine = (r.rows || []).find((x) => x.id === S.playerId);
    body = `
      <div class="g10-sort done">
        <div class="g10-sort-axis" aria-hidden="true"><b>最平</b><i></i><b class="hi">最貴</b></div>
        <div class="g10-sort-list">
          ${r.order.map((idx, pos) => {
            const item = r.items[idx];
            const ok = mine ? mine.order[pos] === idx : null;
            return `
              <div class="g10-sort-card ${ok === true ? "ok" : ok === false ? "bad" : ""}">
                <span class="g10-sort-no">${pos + 1}</span>
                <span class="g10-sort-text"><b>${esc(item.title)}</b><small>${item.year} 年參考價${mine && ok === false ? ` · 你排咗「${esc(r.items[mine.order[pos]]?.title || "")}」` : ""}</small></span>
                <span class="g10-sort-price">${g10Money(item.price)}</span>
              </div>
            `;
          }).join("")}
        </div>
      </div>
      ${g10ScoreRows(game, (r.rows || []).map((x) => g10Row({
        id: x.id,
        text: `${esc(g10Nick(x.id))} · 啱 ${x.hits} 個位${x.hits === r.order.length ? " · 全中" : ""}`,
        pts: x.points,
        cls: x.id === S.playerId ? "solid" : ""
      })).join("") + g10MissingRows(r))}
    `;
  } else if (r.type === "cart") {
    const mine = (r.rows || []).find((x) => x.id === S.playerId);
    const best = r.best || { total: 0, picks: [] };
    body = `
      <div class="g10-menu g10-budget"><div class="g10-menu-in">
        <div><small>${esc(r.title || "")}預算</small><b>${g10Money(r.budget)}</b></div>
        <span>最佳組合<br><b class="g10-best">${g10Money(best.total)}</b></span>
      </div></div>
      <div class="g10-cart-grid done">
        ${r.items.map((item, i) => `
          <div class="g10-cart-item ${mine && mine.picks.includes(i) ? "on" : ""} ${best.picks.includes(i) ? "best" : ""}">
            ${mine && mine.picks.includes(i) ? `<span class="g10-check" aria-hidden="true">✓</span>` : ""}
            <b>${esc(item.title)}</b>
            <span class="g10-cart-price">${g10Money(item.price)}</span>
          </div>
        `).join("")}
      </div>
      <p class="g10-note small">藍框係你揀嘅貨；虛線係最接近預算嘅組合。</p>
      ${g10ScoreRows(game, (r.rows || []).map((x) => g10Row({
        id: x.id,
        text: x.over
          ? `${esc(g10Nick(x.id))} · ${g10Money(x.total)} · 超出 ${g10Money(x.total - r.budget)}`
          : `${esc(g10Nick(x.id))} · ${g10Money(x.total)} · 差 ${g10Money(x.diff)}${x.bonus ? " · 最近" : ""}`,
        pts: x.points + (x.bonus || 0),
        cls: x.over ? "bust" : x.id === S.playerId ? "solid" : ""
      })).join("") + g10MissingRows(r))}
    `;
  }

  $("#gamePanel").innerHTML = `
    <div class="g10-root g10-reveal">
      ${g10Head(game, `<span class="g10-reveal-badge">揭曉</span>`)}
      ${body}
      ${g10RevealFoot(game)}
    </div>
  `;
  g10StartRevealTimer(game);
  g10CountUp($("#g10PriceNum"));
}

// 真實價錢跳錶
function g10CountUp(el) {
  if (!el) return;
  const to = Number(el.dataset.to) || 0;
  let reduce = false;
  try { reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches; } catch (e) {}
  if (reduce || to <= 0) return;
  const start = performance.now(), dur = 900;
  const step = (now) => {
    if (!el.isConnected) return;
    const k = Math.min(1, (now - start) / dur);
    const eased = 1 - Math.pow(1 - k, 3);
    el.textContent = g10Money(to * eased);
    if (k < 1) requestAnimationFrame(step);
  };
  el.textContent = "$0";
  requestAnimationFrame(step);
}

/* ---- 最終結果：茶記單 ---- */
function g10Winners(game) {
  const ranking = game.ranking || [];
  const top = ranking.length ? ranking[0].score : 0;
  return top > 0 ? ranking.filter((p) => p.score === top) : [];
}

function g10TitleNames(game, t) {
  const ids = t.ids || [];
  return ids.map((id) => g10Nick(id)).join("、");
}

function renderGame10Gameover(game) {
  clearInterval(S.timer);
  const ranking = game.ranking || [];
  const winners = g10Winners(game);
  const isHost = S.room.hostId === S.playerId;
  const rankOf = (score) => 1 + ranking.filter((p) => p.score > score).length;
  const titles = (game.titles || []).filter((t) => (t.ids || []).length);
  const played = game.played || game.total || 0;

  $("#gamePanel").innerHTML = `
    <div class="g10-root g10-result">
      ${g10Stripe()}
      <div class="g10-champ">
        <span class="g10-champ-en">PRICE KING${game.endedEarly ? " · 提前結算" : ""}</span>
        <span class="g10-champ-label">今晚嘅估價王</span>
        <b class="g10-champ-name">${winners.length ? winners.map((p) => esc(g10Nick(p.id))).join("、") : "冇人"}</b>
        ${winners.length ? `<span class="g10-champ-score">${winners[0].score.toLocaleString("en-US")} 分</span>` : ""}
      </div>
      <div class="g10-bill">
        <div class="g10-bill-head"><b>茶記單 · 排名</b><span>枱號 ${ranking.length} 人 · ${played} 題</span></div>
        ${ranking.map((p) => `
          <div class="g10-bill-row ${p.id === S.playerId ? "me" : ""} ${rankOf(p.score) === 1 && p.score > 0 ? "first" : ""}">
            <span><i>${rankOf(p.score)}</i>${esc(p.id === S.playerId ? "你" : p.nickname)}</span>
            <b>${p.score.toLocaleString("en-US")}</b>
          </div>
        `).join("")}
      </div>
      ${titles.length ? `
        <div class="g10-titles">
          ${titles.map((t, i) => `
            <div class="g10-title ${i === 0 ? "red" : ""}">
              <b>${esc(G10_TITLE_META[t.key]?.name || "")}</b>
              <small>${esc(G10_TITLE_META[t.key]?.sub || "")}</small>
              <span>${esc(g10TitleNames(game, t))}</span>
            </div>
          `).join("")}
        </div>` : ""}
      <div class="g10-end-actions">
        ${isHost
          ? `<button type="button" class="g10-cta" onclick="matchRestart()">再來一場</button>`
          : `<p class="g10-note">等房主決定再來一場定返回房間</p>`}
        <div class="g10-end-row">
          ${isHost
            ? `<button type="button" class="g10-ghost" onclick="matchLobby()">返回房間</button>`
            : `<button type="button" class="g10-ghost" onclick="leaveRoom()">離開房間</button>`}
          <button type="button" class="g10-ghost" onclick="g10SaveImage()">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v12"></path><path d="M7 10l5 5 5-5"></path><path d="M4 19h16"></path></svg>
            儲存圖片
          </button>
        </div>
      </div>
    </div>
  `;
}

/* ---- 結果圖（canvas 畫，手機長按儲存） ---- */
async function g10ResultImage(game) {
  const ranking = game.ranking || [];
  const winners = g10Winners(game);
  const titles = (game.titles || []).filter((t) => (t.ids || []).length);
  try {
    await Promise.all([
      document.fonts?.load?.('900 40px "Noto Serif HK"', "估價王今晚嘅"),
      document.fonts?.load?.('700 14px "Nunito"')
    ]);
  } catch {}

  const W = 390, pad = 22;
  const serif = '"Noto Serif HK", "Songti TC", serif';
  const sans = '"Nunito", "PingFang HK", "Noto Sans HK", sans-serif';
  const rowH = 32;
  const titleRows = Math.ceil(titles.length / 2);
  const H = 14 + 150 + 52 + ranking.length * rowH + 24 + titleRows * 74 + (titles.length ? 12 : 0) + 46;
  const scale = 3;
  const canvas = document.createElement("canvas");
  canvas.width = W * scale; canvas.height = H * scale;
  const ctx = canvas.getContext("2d");
  ctx.scale(scale, scale);

  const RED = "#B5303A", BLUE = "#1A47A0", INK = "#16336E", SUB = "#4A5A80";
  // 米白格紋底
  ctx.fillStyle = "#F6F2EA"; ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = "#E7E0D1"; ctx.lineWidth = 1;
  for (let x = 21.5; x < W; x += 22) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke(); }
  for (let y = 21.5; y < H; y += 22) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke(); }
  // 紅白藍條紋
  const stripe = (y, h) => {
    for (let x = 0; x < W; x += 52) {
      ctx.fillStyle = RED; ctx.fillRect(x, y, 20, h);
      ctx.fillStyle = "#fff"; ctx.fillRect(x + 20, y, 6, h);
      ctx.fillStyle = BLUE; ctx.fillRect(x + 26, y, 20, h);
      ctx.fillStyle = "#fff"; ctx.fillRect(x + 46, y, 6, h);
    }
  };
  stripe(0, 14);

  let y = 14 + 28;
  ctx.textAlign = "center";
  ctx.fillStyle = BLUE; ctx.font = `800 11px ${sans}`;
  ctx.fillText("P R I C E   K I N G", W / 2, y);
  y += 24;
  ctx.fillStyle = RED; ctx.font = `900 18px ${serif}`;
  ctx.fillText("今晚嘅估價王", W / 2, y);
  y += 46;
  ctx.fillStyle = INK;
  const champ = winners.length ? winners.map((p) => p.nickname).join("、") : "冇人";
  let size = 40;
  ctx.font = `900 ${size}px ${serif}`;
  while (ctx.measureText(champ).width > W - pad * 2 && size > 18) { size -= 2; ctx.font = `900 ${size}px ${serif}`; }
  ctx.fillText(champ, W / 2, y);
  y += 14;
  if (winners.length) {
    const s = `${winners[0].score.toLocaleString("en-US")} 分`;
    ctx.font = `900 15px ${serif}`;
    const w = ctx.measureText(s).width + 28;
    ctx.fillStyle = RED;
    ctx.beginPath(); ctx.roundRect ? ctx.roundRect(W / 2 - w / 2, y, w, 26, 6) : ctx.rect(W / 2 - w / 2, y, w, 26); ctx.fill();
    ctx.fillStyle = "#fff"; ctx.fillText(s, W / 2, y + 18);
  }
  y = 14 + 150;

  // 茶記單
  const bx = 30, bw = W - 60, bh = 40 + ranking.length * rowH;
  ctx.save();
  ctx.translate(W / 2, y + bh / 2); ctx.rotate(-1.5 * Math.PI / 180); ctx.translate(-W / 2, -(y + bh / 2));
  ctx.fillStyle = "#fff"; ctx.fillRect(bx, y, bw, bh);
  ctx.strokeStyle = "#B9C6E4"; ctx.lineWidth = 1; ctx.strokeRect(bx + 0.5, y + 0.5, bw - 1, bh - 1);
  ctx.textAlign = "left"; ctx.fillStyle = BLUE; ctx.font = `900 15px ${serif}`;
  ctx.fillText("茶記單 · 排名", bx + 14, y + 24);
  ctx.textAlign = "right"; ctx.fillStyle = SUB; ctx.font = `700 11px ${sans}`;
  ctx.fillText(`枱號 ${ranking.length} 人 · ${game.played || game.total || 0} 題`, bx + bw - 14, y + 24);
  ctx.fillStyle = BLUE; ctx.fillRect(bx + 14, y + 32, bw - 28, 2);
  let ry = y + 34;
  ranking.forEach((p, i) => {
    const rank = 1 + ranking.filter((x) => x.score > p.score).length;
    const first = rank === 1 && p.score > 0;
    ctx.textAlign = "left";
    ctx.fillStyle = first ? RED : BLUE; ctx.font = `800 14px ${sans}`;
    ctx.fillText(String(rank), bx + 14, ry + 21);
    ctx.fillStyle = INK; ctx.font = `700 15px ${sans}`;
    let name = p.nickname;
    while (ctx.measureText(name).width > bw - 130 && name.length > 1) name = name.slice(0, -1);
    ctx.fillText(name === p.nickname ? name : name + "…", bx + 38, ry + 21);
    ctx.textAlign = "right"; ctx.fillStyle = first ? RED : INK; ctx.font = `900 15px ${serif}`;
    ctx.fillText(p.score.toLocaleString("en-US"), bx + bw - 14, ry + 21);
    if (i < ranking.length - 1) { ctx.fillStyle = "#D6E0F3"; ctx.fillRect(bx + 14, ry + rowH - 1, bw - 28, 1); }
    ry += rowH;
  });
  ctx.restore();
  y += bh + 24;

  // 稱號
  const tw = (W - pad * 2 - 8) / 2;
  titles.forEach((t, i) => {
    const tx = pad + (i % 2) * (tw + 8);
    const ty = y + Math.floor(i / 2) * 74;
    const meta = G10_TITLE_META[t.key] || {};
    ctx.fillStyle = "#fff"; ctx.fillRect(tx, ty, tw, 64);
    ctx.strokeStyle = i === 0 ? RED : BLUE; ctx.lineWidth = 2; ctx.strokeRect(tx + 1, ty + 1, tw - 2, 62);
    ctx.textAlign = "left";
    ctx.fillStyle = i === 0 ? RED : BLUE; ctx.font = `900 15px ${serif}`;
    ctx.fillText(meta.name || "", tx + 10, ty + 22);
    ctx.fillStyle = SUB; ctx.font = `700 10px ${sans}`;
    ctx.fillText(meta.sub || "", tx + 10, ty + 37);
    ctx.fillStyle = INK; ctx.font = `800 13px ${sans}`;
    let names = (t.ids || []).map((id) => ranking.find((p) => p.id === id)?.nickname || "").join("、");
    while (ctx.measureText(names).width > tw - 20 && names.length > 1) names = names.slice(0, -2) + "…";
    ctx.fillText(names, tx + 10, ty + 55);
  });
  y += titleRows * 74 + (titles.length ? 12 : 0);

  const d = new Date();
  const date = `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, "0")}.${String(d.getDate()).padStart(2, "0")}`;
  ctx.fillStyle = SUB; ctx.font = `700 11px ${sans}`;
  ctx.textAlign = "left"; ctx.fillText("Price King 估價王", pad, y + 6);
  ctx.textAlign = "right"; ctx.fillText(date, W - pad, y + 6);
  stripe(H - 14, 14);
  return canvas.toDataURL("image/png");
}

window.g10SaveImage = async () => {
  const game = S.room?.gameState;
  if (!game || game.phase !== "gameover") return;
  const overlay = document.createElement("div");
  overlay.className = "confirm-overlay g10-img-overlay";
  overlay.innerHTML = `
    <div class="confirm-card g10-img-card">
      <div class="g10-img-box"><p class="g10-note">生成緊結果圖……</p></div>
      <p class="g10-note">手機長按張圖就可以儲存</p>
      <div class="g10-end-row">
        <a class="g10-ghost hidden" id="g10ImgDl" download="price-king.png">下載圖片</a>
        <button type="button" class="g10-ghost" data-close>關閉</button>
      </div>
    </div>
  `;
  overlay.addEventListener("click", (e) => { if (e.target === overlay || e.target.closest("[data-close]")) overlay.remove(); });
  document.body.appendChild(overlay);
  try {
    const url = await g10ResultImage(game);
    overlay.querySelector(".g10-img-box").innerHTML = `<img src="${url}" alt="估價王結果">`;
    const dl = overlay.querySelector("#g10ImgDl");
    dl.href = url;
    dl.download = `price-king-${S.room?.code || ""}.png`;
    dl.classList.remove("hidden");
  } catch (e) {
    overlay.querySelector(".g10-img-box").innerHTML = `<p class="g10-note">生成唔到圖片</p>`;
  }
};

window.g10EndEarly = async () => {
  const ok = await askConfirm("提前結算？會用目前分數排名。");
  if (!ok) return;
  send({ type: "g10:end" });
};

// 已載入完：套用地區設定（台灣地區隱藏估價王）
g10ApplyRegion();
