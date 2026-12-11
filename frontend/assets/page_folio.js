window.DrumPages = window.DrumPages || {};

window.DrumPages.FolioPage = {
  props: ["token", "active"],
  data: function () {
    return {
      rows: [],
      channel: "",
      cleanOnly: false,
      detail: null,
      message: "",
    };
  },
  computed: {
    rtrViolations: function () {
      // drumcan-10 正式录包册面：册内不得存在远程位=1 且带非空载荷的页。
      return this.rows.filter((row) => row.remote && Number(row.payload_len || 0) > 0);
    },
    rtrOk: function () {
      return this.rtrViolations.length === 0;
    },
  },
  watch: {
    active: function (value) {
      if (value) this.reload();
    },
  },
  mounted: function () {
    this.reload();
  },
  methods: {
    async reload() {
      const query = [];
      if (this.channel) query.push("channel=" + encodeURIComponent(this.channel));
      if (this.cleanOnly) query.push("clean=1");
      const path = "/api/logbook" + (query.length ? "?" + query.join("&") : "");
      const result = await window.DrumApi(path, {}, this.token);
      this.rows = (result.data && result.data.rows) || [];
    },
    async open(row) {
      const result = await window.DrumApi("/api/logbook/" + row.id, {}, this.token);
      if (result.status !== 200) {
        this.message = "册页打不开";
        return;
      }
      this.detail = result.data.row;
      this.message = "";
    },
  },
  template: `
    <section class="book">
      <div class="gutter">
        <div class="stitches"></div>
        <div style="padding:16px 18px 28px">
          <h2>正式录包册</h2>
          <div class="rtr-strip" :class="rtrOk ? 'ok' : 'bad'">
            请求位校验终态：共 {{ rows.length }} 页 ｜ 远程位=1 且夹带载荷 <strong>{{ rtrViolations.length }}</strong> 页
            —— {{ rtrOk ? "drumcan-10 达标：远程冒充数据零升册（DC-RTR-10 伪装请求只进废帧匣）" : "发现伪装页，立即停册核查！" }}
          </div>
          <div class="filters">
            <label>通道 <input v-model="channel" placeholder="留空为全部" @change="reload" /></label>
            <label>只看干净 <input type="checkbox" v-model="cleanOnly" @change="reload" /></label>
            <button class="line" type="button" @click="reload">刷新</button>
          </div>
          <table>
            <thead>
              <tr>
                <th>序号</th><th>通道</th><th>标识</th><th>RTR</th><th>电控</th><th>长</th><th>载荷</th><th>重传</th><th>干净</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="row in rows" :key="row.id" @click="open(row)">
                <td class="mono">{{ row.sequence }}</td>
                <td>{{ row.channel }}</td>
                <td class="mono">{{ row.arbitration_hex }}</td>
                <td><span class="rtr-cell" :class="{ bad: row.remote && row.payload_len > 0 }">{{ row.remote ? "远程" : "数据" }}</span></td>
                <td>{{ row.ecu_name }}</td>
                <td>{{ row.dlc }}</td>
                <td class="mono">{{ row.payload_hex }}</td>
                <td>{{ row.retry_count }}</td>
                <td>{{ row.clean ? "干净" : "带标记" }}</td>
              </tr>
            </tbody>
          </table>
          <p v-if="!rows.length">册里还没有符合条件的页。</p>
          <article v-if="detail" class="card" style="margin-top:12px">
            <h3>册页 {{ detail.id }} · 册脊 {{ detail.stub ? "已齐" : "缺失" }}</h3>
            <p>远程位：{{ detail.remote ? "1（远程）" : "0（数据）" }}　载荷长度：{{ detail.payload_len }} 字节　校核 {{ detail.crc_hex }}　位长 {{ detail.bit_length }}　时刻 {{ detail.wall_text }}</p>
            <p>标记：{{ detail.fault_tags.join("、") || "无" }}</p>
            <p v-if="detail.stub" class="mono">册脊校核 {{ detail.stub.crc_hex }}</p>
          </article>
          <p v-if="message" class="banner bad">{{ message }}</p>
        </div>
      </div>
    </section>
  `,
};
