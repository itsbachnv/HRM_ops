// Nạp thêm vào service worker: nhận thông báo đẩy khi app đang đóng.
self.addEventListener('push', (e) => {
  let d = {}
  try { d = e.data.json() } catch { /* giữ mặc định */ }
  e.waitUntil(self.registration.showNotification(d.title || 'HRM-Ops', {
    body: d.body || 'Có tin nhắn mới', tag: d.tag || 'hrm', renotify: true, icon: '/icon-192.png', data: { url: d.url },
    ...(d.call ? { requireInteraction: true, vibrate: [600, 400, 600, 400, 600, 400, 600] } : {}),
  }))
})

self.addEventListener('notificationclick', (e) => {
  e.notification.close()
  const to = e.notification.data && e.notification.data.url
  const url = typeof to === 'string' && /^\/(?!\/)/.test(to) ? to : '/'
  e.waitUntil((async () => {
    const tabs = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    if (tabs.length) {
      const c = tabs.find((x) => x.focused) || tabs[0]
      c.postMessage({ open: url })
      return c.focus()
    }
    return self.clients.openWindow(url)
  })())
})
