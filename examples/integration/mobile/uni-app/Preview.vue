<template>
  <web-view :src="entry" @message="receive" />
</template>

<script>
export default {
  data() {
    return {
      entry: 'https://preview.example.com/preview/uni.html',
      requestId: 0,
      ready: false,
      paginated: false,
    }
  },
  methods: {
    receive(event) {
      for (const message of event.detail.data) {
        if (message.protocol !== 1) continue
        if (message.type === 'ready' && !this.ready) {
          this.ready = true
          this.send('open', { source: './sample.docx' })
        }
        if (message.type === 'loaded') {
          this.paginated = message.paginated
          uni.setNavigationBarTitle({ title: message.format.toUpperCase() })
        } else if (message.type === 'error') {
          uni.setNavigationBarTitle({ title: '打开失败' })
        }
      }
    },
    send(type, payload = {}) {
      // #ifdef APP-PLUS
      const child = this.$scope
        .$getAppWebview()
        .children()
        .find(view => view.getURL() === this.entry)
      if (!child || !this.ready) return
      const command = { protocol: 1, type, requestId: ++this.requestId, ...payload }
      child.evalJS('window.sendPreview(' + JSON.stringify(command) + ')')
      // #endif
    },
  },
  onNavigationBarButtonTap() {
    if (this.paginated) this.send('nextPage')
  },
  onUnload() {
    this.send('cancel')
  },
}
</script>
