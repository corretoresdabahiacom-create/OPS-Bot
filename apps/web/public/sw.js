// Aviso sem dados: o servidor não envia conteúdo; mostramos só um texto fixo. Aprovar exige abrir o painel (login + MFA).
self.addEventListener('push', (e) => e.waitUntil(self.registration.showNotification('OPS Bot', { body: 'Há uma ação aguardando sua aprovação.', tag: 'uob-approval', renotify: true })));
self.addEventListener('notificationclick', (e) => { e.notification.close(); e.waitUntil(self.clients.matchAll({ type: 'window' }).then((cs) => (cs[0] ? cs[0].focus() : self.clients.openWindow('/')))); });
