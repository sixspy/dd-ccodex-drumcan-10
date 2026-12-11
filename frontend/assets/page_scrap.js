window.DrumPages = window.DrumPages || {};

window.DrumPages.ScrapPage = {
  props: ["token", "active"],
  data: function () {
    return {
      rows: [],
      keyword: "",
      opened: null,
      policy: null,
      busyId: null,
      message: "",
      messageBad: false,
    };
  },
  computed: {
    shown: function () {
      const word = this.keyword.trim();
      if (!word) return this.rows;
      return this.rows.filter((row) => (row.summary || "").indexOf(word) >= 0
        || row.channel.indexOf(word) >= 0
        || (row.hold_kind || "").indexOf(word) >= 0);
    },
    rtrCount: function () {
      return this.rows.filter((row) => row.rtr_pose).length;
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
      const result = await window.DrumApi("/api/drumcan10/policy", {}, this.token);
      if (result.status === 200) this.policy = result.data;
    },
    async reload() {
      const result = await window.DrumApi("/api/scrap", {}, this.token);
      this.rows = (result.data && result.data.rows) || [];
    },
    async open(row) {
      const result = await window.DrumApi("/api/scrap/" + row.id, {}, this.token);
      this.opened = result.status === 200 ? result.data.row : null;
    },
    async promote(row) {
      this.busyId = row.id;
      this.message = "";
      const result = await window.DrumApi("/api/scrap/" + row.id + "/promote", {
        method: "POST",
        body: JSON.stringify({ clear_remote: true }),
      }, this.token);
      this.busyId = null;
      const data = result.data || {};
      if (result.status !== 200) {
        this.messageBad = true;
        this.message = data.message || "摘位升册被拒绝";
        return;
      }
      this.messageBad = false;
      this.message = (data.already ? "该暂扣帧已升册：册页 #" : "已摘掉远程位并单次升册：册页 #") + data.folio_id + "。";
      await this.reload();
      await this.open({ id: row.id });
    },
  },
  template: `
    <section class="casket">
      <h2>废帧匣</h2>
      <p>这里只陈列被拒绝的帧，正式册的页不会混进来。drumcan-10 乙口径：远程夹带载荷的请求先在此暂扣（rtr_pose），摘掉远程位并重判通过后，才允许单次升正。</p>
      <div class="policy-strip" v-if="policy">
        <span class="policy-tag">drumcan-10 · 乙口径</span>
        <span class="policy-text">同一暂扣记录由领取表保证只升册一次；并发两支路升册返回同一册页。</span>
      </div>
      <div class="filters">
        <label>筛选 <input v-model="keyword" placeholder="原因 / 通道 / rtr_pose" /></label>
        <button class="line" type="button" @click="reload">刷新</button>
        <span class="mono dim">RTR 暂扣 {{ rtrCount }} 条</span>
      </div>
      <p v-if="message" class="banner" :class="{ bad: messageBad }">{{ message }}</p>
      <table>
        <thead>
          <tr><th>时刻</th><th>通道</th><th>标识</th><th>序号</th><th>原因</th><th>处置 / 升册</th></tr>
        </thead>
        <tbody>
          <tr v-for="row in shown" :key="row.id" class="scrap-row" @click="open(row)">
            <td>{{ row.wall_text }}</td>
            <td>{{ row.channel }}</td>
            <td class="mono">{{ row.arbitration_hex }}</td>
            <td class="mono">{{ row.sequence }}</td>
            <td>{{ row.summary }}</td>
            <td @click.stop>
              <span v-if="row.rtr_pose && row.promoted_folio_id" class="hold-badge done">已升册 #{{ row.promoted_folio_id }}</span>
              <span v-else-if="row.rtr_pose" class="hold-badge rtr">RTR夹带暂扣</span>
              <span v-else class="hold-badge plain">普通废帧</span>
              <button
                v-if="row.rtr_pose && !row.promoted_folio_id"
                class="solid mini promote-btn"
                type="button"
                :disabled="busyId === row.id"
                @click="promote(row)"
              >{{ busyId === row.id ? "升册中…" : "摘掉远程位 · 单次升册" }}</button>
            </td>
          </tr>
        </tbody>
      </table>
      <p v-if="!shown.length">匣中没有匹配的废帧。</p>
      <article v-if="opened" class="card" style="margin-top:12px">
        <h3>废帧 {{ opened.id }} <span v-if="opened.rtr_pose" class="hold-badge rtr">rtr_pose</span>
          <span v-if="opened.promoted_folio_id" class="hold-badge done">已升册 #{{ opened.promoted_folio_id }}</span>
        </h3>
        <p class="mono">原始请求留存：<span v-if="opened.origin_request">{{ JSON.stringify(opened.origin_request) }}</span><span v-else>（旧记录未留存）</span></p>
        <p v-if="opened.promotion" class="mono">升册领取：{{ opened.promotion.status }} → folio {{ opened.promotion.folio_id || "—" }}（{{ opened.promotion.operator_name }}）</p>
        <p v-for="hint in opened.hints" :key="hint.code">{{ hint.text }}。{{ hint.hint }}</p>
      </article>
    </section>
  `,
};
