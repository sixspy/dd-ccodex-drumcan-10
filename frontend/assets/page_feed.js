window.DrumPages = window.DrumPages || {};

// DC-RTR-10 台架样本的离线兜底（正常情况下从 /api/drumcan10/sample 取同一夹具）。
const DRUM10_SAMPLE_FALLBACK = {
  channel: "CAN_A",
  arbitration_hex: "1A0",
  extended: false,
  brs: 1,
  brs_data: 1,
  esi: 0,
  dlc: 8,
  payload_hex: "DC10A5A5A5A5A5A5",
  remote: true,
  sequence: 13,
  ecu_name: "INV-A",
  nominal_bitrate: 500000,
  data_bitrate: 2000000,
  fd: true,
};

function emptyFeed() {
  return {
    channel: "CAN_A",
    arbitration_hex: "1A0",
    extended: false,
    brs: 1,
    brs_data: "",
    esi: 0,
    dlc: 8,
    payload_hex: "",
    remote: false,
    sequence: 13,
    ecu_name: "INV-A",
    nominal_bitrate: "",
    data_bitrate: "",
    crc_hex: "",
    raw_dyn_bits: "",
    fd: true,
  };
}

window.DrumPages.FeedPage = {
  props: ["token", "active"],
  data: function () {
    return {
      form: emptyFeed(),
      channels: [],
      ecus: [],
      filters: [],
      ladder: [],
      banner: "",
      bad: false,
      busy: false,
      policy: null,
      sample: null,
      // 最近一次服务端裁决（/api/feed 或归一化后的 /api/preview），驱动交付栏灯色。
      verdict: null,
    };
  },
  computed: {
    channelEcus: function () {
      return this.ecus.filter((item) => item.channel === this.form.channel);
    },
    channelFilters: function () {
      return this.filters.filter((item) => item.channel === this.form.channel);
    },
    declared: function () {
      const row = this.ladder.find((item) => item.dlc === Number(this.form.dlc));
      return row ? row.payload_len : null;
    },
    actualBytes: function () {
      const hex = String(this.form.payload_hex || "").replace(/\s+/g, "");
      if (!hex) return 0;
      if (hex.length % 2) return null;
      return hex.length / 2;
    },
    liveRtrConflict: function () {
      return !!this.form.remote && this.actualBytes !== null && this.actualBytes > 0;
    },
    delivery: function () {
      const v = this.verdict;
      if (v) {
        const disposition = v.__preview ? v.would : v.disposition;
        const report = v.report || {};
        const guard = report.rtr_guard || {};
        const codes = (report.reasons || []).map((item) => item.code);
        const reasonText = (report.reasons || []).map((item) => item.text).join("；");
        if (disposition === "folio") {
          return {
            tone: "go",
            icon: "●",
            title: "交割绿 · 已按周期数据帧写入正式录包册",
            detail: "册页 #" + (v.folio_id || "") + "，册脊同事务落库；本帧远程位为 0、载荷与长度码一致。",
            folioId: v.folio_id,
            scrapId: null,
          };
        }
        if (disposition === "retry") {
          return {
            tone: "retry",
            icon: "↻",
            title: "重传 · 只累加次数，不覆盖原册页",
            detail: "原册页 #" + v.folio_id + " 的载荷与时刻保持不变。",
            folioId: v.folio_id,
            scrapId: null,
          };
        }
        // disposition === 'scrap'（或预览 would=scrap）
        if (guard.pose_block || codes.indexOf("remote_pose") >= 0) {
          return {
            tone: "block",
            icon: "✕",
            title: "拦截红 · 远程帧夹带载荷（remote_pose），禁止按周期数据交割",
            detail:
              "RTR=1 且携带 " + (guard.payload_len != null ? guard.payload_len : this.actualBytes) +
              " 字节私货；drumcan-10 乙口径：正式册零增，整笔暂扣废帧匣" +
              (v.scrap_id ? "（暂扣 #" + v.scrap_id + "）" : "（预览未落库）") +
              "。摘掉远程位并重判通过前不得升册。" + (reasonText ? " 原因：" + reasonText : ""),
            folioId: null,
            scrapId: v.scrap_id || null,
          };
        }
        return {
          tone: "reject",
          icon: "!",
          title: "未交付 · 命中废帧原因，不能亮交割绿",
          detail: reasonText || "该帧不满足正式入册条件。",
          folioId: null,
          scrapId: v.scrap_id || null,
        };
      }
      // 尚无服务端裁决时，先给出生成式位校验提示（最终灯色以服务端为准）。
      if (this.liveRtrConflict) {
        return {
          tone: "block",
          icon: "✕",
          title: "请求位校验（本地预演）：远程位=1 且夹带 " + this.actualBytes + " 字节 → 矛盾",
          detail: "提交后必命中 remote_pose：正式录包册零增，请求进入废帧匣 rtr_pose 暂扣。可点“写入判定”取得服务端终判。",
          folioId: null,
          scrapId: null,
        };
      }
      if (this.form.remote) {
        return {
          tone: "neutral",
          icon: "○",
          title: "纯远程请求 · 数据场为空",
          detail: "RTR=1 且载荷 0 字节才符合远程请求语义；本工作台只收 CAN FD 帧，FD 远程位另有 fd_remote 约束。",
          folioId: null,
          scrapId: null,
        };
      }
      if (this.actualBytes !== null && this.declared !== null && this.actualBytes === this.declared) {
        return {
          tone: "go-wait",
          icon: "●",
          title: "字段自洽 · 可按周期数据帧提交（待服务端终判）",
          detail: "长度码 " + this.form.dlc + " 与 " + this.actualBytes + " 字节载荷一致；仲裁/登记/序号仍以服务端判定为准。",
          folioId: null,
          scrapId: null,
        };
      }
      return {
        tone: "idle",
        icon: "·",
        title: "交付栏待命",
        detail: "载入 DC-RTR-10 台架样本，或填写帧字段后点“写入判定”；裁决灯色由服务端请求位校验面驱动。",
        folioId: null,
        scrapId: null,
      };
    },
  },
  watch: {
    active: function (value) {
      if (value) this.reload();
    },
  },
  mounted: function () {
    this.reload();
    this.loadPolicy();
  },
  methods: {
    async loadPolicy() {
      const policy = await window.DrumApi("/api/drumcan10/policy", {}, this.token);
      if (policy.status === 200) this.policy = policy.data;
      const sample = await window.DrumApi("/api/drumcan10/sample", {}, this.token);
      if (sample.status === 200 && sample.data && sample.data.sample) this.sample = sample.data.sample;
    },
    async reload() {
      const channels = await window.DrumApi("/api/registry/channels", {}, this.token);
      const ecus = await window.DrumApi("/api/registry/ecus", {}, this.token);
      const filters = await window.DrumApi("/api/registry/filters", {}, this.token);
      const ladder = await window.DrumApi("/api/registry/dlc-ladder", {}, this.token);
      this.channels = (channels.data && channels.data.channels) || [];
      this.ecus = (ecus.data && ecus.data.ecus) || [];
      this.filters = (filters.data && filters.data.filters) || [];
      this.ladder = (ladder.data && ladder.data.rows) || [];
      if (!this.channels.some((item) => item.name === this.form.channel) && this.channels[0]) {
        this.form.channel = this.channels[0].name;
      }
    },
    loadSample() {
      const req = (this.sample && this.sample.request) || DRUM10_SAMPLE_FALLBACK;
      this.form = Object.assign(emptyFeed(), JSON.parse(JSON.stringify(req)));
      this.verdict = null;
      this.banner = "";
      this.bad = false;
    },
    body() {
      const form = this.form;
      const payload = {
        channel: form.channel,
        arbitration_hex: form.arbitration_hex,
        extended: !!form.extended,
        brs: Number(form.brs),
        esi: Number(form.esi),
        dlc: Number(form.dlc),
        payload_hex: form.payload_hex,
        remote: !!form.remote,
        sequence: Number(form.sequence),
        ecu_name: form.ecu_name,
        fd: true,
      };
      if (form.brs_data !== "" && form.brs_data !== null && form.brs_data !== undefined) {
        payload.brs_data = Number(form.brs_data);
      }
      if (form.nominal_bitrate !== "") payload.nominal_bitrate = Number(form.nominal_bitrate);
      if (form.data_bitrate !== "") payload.data_bitrate = Number(form.data_bitrate);
      if (form.crc_hex) payload.crc_hex = form.crc_hex;
      if (form.raw_dyn_bits) payload.raw_dyn_bits = form.raw_dyn_bits;
      return payload;
    },
    async submit() {
      this.busy = true;
      this.banner = "";
      const result = await window.DrumApi("/api/feed", {
        method: "POST",
        body: JSON.stringify(this.body()),
      }, this.token);
      this.busy = false;
      const data = result.data || {};
      if (result.status !== 200) {
        this.bad = true;
        this.verdict = null;
        this.banner = data.message || "投喂被拒绝";
        return;
      }
      // 交付栏只认服务端裁决，杜绝界面按周期格式自行亮绿。
      this.verdict = data;
      this.bad = data.disposition === "scrap" || data.disposition !== "folio";
      if (data.disposition === "folio") {
        this.banner = "已写入正式录包册，册页 " + data.folio_id;
        this.form.sequence = Number(this.form.sequence) + 1;
      } else if (data.disposition === "retry") {
        this.banner = "重传只增加了次数，原册页 " + data.folio_id + " 的载荷没有被盖住";
      } else {
        const reasons = (data.report && data.report.reasons) || [];
        this.banner = "进入废帧匣：" + reasons.map((item) => item.text).join("；");
      }
    },
    async previewOnly() {
      this.busy = true;
      this.banner = "";
      const result = await window.DrumApi("/api/preview", {
        method: "POST",
        body: JSON.stringify(this.body()),
      }, this.token);
      this.busy = false;
      const data = result.data || {};
      if (result.status !== 200) {
        this.bad = true;
        this.verdict = null;
        this.banner = data.message || "预览失败";
        return;
      }
      this.verdict = { __preview: true, would: data.would, report: data.report };
      this.bad = data.would === "scrap";
      this.banner = "解码预览不落库；若落库处置为 " + data.would;
    },
    goScrap() {
      if (window.DrumNav) window.DrumNav.go("scrap");
    },
    toPreview() {
      sessionStorage.setItem("drumcan_draft", JSON.stringify(this.body()));
      if (window.DrumNav) window.DrumNav.go("preview");
    },
    useEcu(ecu) {
      this.form.ecu_name = ecu.ecu_name;
      this.form.arbitration_hex = ecu.arbitration_hex;
      this.form.extended = !!ecu.extended;
      this.form.channel = ecu.channel;
    },
  },
  template: `
    <section class="sheet feed-sheet">
      <div class="delivery-bar" :class="'tone-' + delivery.tone" role="status" aria-live="polite">
        <span class="lamp-dot" aria-hidden="true">{{ delivery.icon }}</span>
        <div class="delivery-text">
          <strong>{{ delivery.title }}</strong>
          <p>{{ delivery.detail }}</p>
        </div>
        <button v-if="delivery.scrapId" class="solid mini delivery-cta" type="button" @click="goScrap">
          去废帧匣 #{{ delivery.scrapId }} 摘位升册
        </button>
      </div>

      <div class="policy-strip" v-if="policy">
        <span class="policy-tag">drumcan-10 · 乙口径</span>
        <span class="policy-text">{{ policy.path_name }}。{{ policy.rule }}</span>
        <button class="line mini" type="button" @click="loadSample">载入台架样本 DC-RTR-10</button>
      </div>

      <form class="form" @submit.prevent="submit">
        <h2>CAN 帧投喂</h2>
        <label>通道
          <select v-model="form.channel">
            <option v-for="item in channels" :key="item.name" :value="item.name">{{ item.name }} · {{ item.note }}</option>
          </select>
        </label>
        <label>仲裁标识 <input v-model="form.arbitration_hex" class="mono" /></label>
        <label>扩展帧 <input type="checkbox" v-model="form.extended" /></label>
        <label>长度码
          <select v-model.number="form.dlc">
            <option v-for="row in ladder" :key="row.dlc" :value="row.dlc">{{ row.dlc }} → {{ row.payload_len }} 字节</option>
          </select>
        </label>
        <label>载荷 <textarea v-model="form.payload_hex" class="mono" placeholder="偶数字节的十六进制"></textarea></label>
        <p class="banner length-banner" :class="{ bad: actualBytes !== null && declared !== null && actualBytes !== declared }">
          长度码声明 {{ declared === null ? "无效" : declared + " 字节" }}，当前载荷 {{ actualBytes === null ? "还不是偶数字节" : actualBytes + " 字节" }}。
        </p>
        <label>速率切换 <select v-model.number="form.brs"><option :value="1">1 数据段升速</option><option :value="0">0 全程标称</option></select></label>
        <label>数据场切换 <input v-model="form.brs_data" placeholder="留空则与控制场相同" /></label>
        <label>错误指示 <select v-model.number="form.esi"><option :value="0">0 错误主动</option><option :value="1">1 错误被动</option></select></label>
        <label>远程请求(RTR) <input type="checkbox" v-model="form.remote" /></label>
        <p class="rtr-hint" :class="{ hot: liveRtrConflict, ok: form.remote && !liveRtrConflict }">
          RTR 位当前 {{ form.remote ? "拉高 1" : "拉低 0" }} ｜ 载荷 {{ actualBytes === null ? "非偶数字节" : actualBytes + " 字节" }}
          <template v-if="liveRtrConflict">→ 矛盾：远程请求不得夹带数据场，drumcan-10 将拦截并暂扣废帧匣。</template>
          <template v-else-if="form.remote">→ 合法远程请求的数据场必须为空。</template>
          <template v-else>→ 数据帧按周期格式受理。</template>
        </p>
        <label>总线序号 <input v-model.number="form.sequence" type="number" min="0" max="65535" /></label>
        <label>电控名称 <input v-model="form.ecu_name" /></label>
        <label>校核 <input v-model="form.crc_hex" class="mono" placeholder="留空则由录包计算" /></label>
        <div class="row-actions">
          <button class="solid" type="submit" :disabled="busy">写入判定</button>
          <button class="line" type="button" :disabled="busy" @click="previewOnly">只解码</button>
          <button class="line" type="button" @click="toPreview">去解码预览页</button>
        </div>
        <p v-if="banner" class="banner" :class="{ bad: bad }">{{ banner }}</p>
      </form>
      <aside class="side">
        <h2>本通道登记</h2>
        <article v-for="ecu in channelEcus" :key="ecu.id" class="ecu">
          <button class="line" type="button" @click="useEcu(ecu)">{{ ecu.ecu_name }}</button>
          <span class="mono">{{ ecu.arbitration_hex }}</span>
          <span class="tag" :class="{ off: ecu.node_class !== 'active' }">{{ ecu.node_label }}</span>
        </article>
        <h2>过滤</h2>
        <article v-for="item in channelFilters" :key="item.id" class="ecu">
          <span>{{ item.label }}</span>
          <span class="mono">{{ item.id_hex }} / {{ item.mask_hex }}</span>
        </article>
      </aside>
    </section>
  `,
};
