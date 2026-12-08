import { repliImageFil, imageHtml, urlImage } from '../web/md-mise-en-page.js';
let ko = 0; const ok = (c, m) => { console.log((c ? 'OK   ' : 'ÉCHEC ') + m); if (!c) ko++; };
const src = urlImage('jacquard', 'mails-par-jour.png');
const r = repliImageFil(src, '31f595d8-7922-44e6-87b3-2915754f3fbe');
ok(r === urlImage('jacquard', 'fils/31f595d8/mails-par-jour.png'), 'repli vers fils/<id8>/');
ok(repliImageFil(r, '31f595d8-7922-44e6-87b3-2915754f3fbe') === null, 'un seul repli (déjà dans fils/)');
ok(repliImageFil('https://x/y.png', 'abc12345') === null, 'adresse externe ignorée');
ok(/<img/.test(imageHtml('mails-par-jour.png', 'Mails', { pid: 'jacquard' })), 'le chemin nu est bien une image dans le chat');
process.exit(ko ? 1 : 0);
