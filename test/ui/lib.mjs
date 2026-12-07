// Outils communs des bancs d'interface (test/ui) : faux modèle local compatible OpenAI et attente.
// Les bancs ne touchent JAMAIS au Jacquard réel : chacun lance une COPIE du code dans un dossier temporaire,
// avec sa propre base, un faux modèle local et des ports à part. Repris de Projets/jacquard-tests/lib.mjs.
import http from 'node:http';

export const sleep = ms => new Promise(r => setTimeout(r, ms));

// ---------- Faux modèle local (compatible OpenAI) ----------
// Réponses selon le dernier message : « LENT » → répond lentement (pour tester l'arrêt), « OUTIL:<nom>:<json> » →
// appelle un outil local, sinon « pong ». Compte les appels reçus.
export function fauxModele(port) {
  const stats = { appels: 0, derniers: [] };
  const srv = http.createServer(async (req, res) => {
    let body = ''; for await (const c of req) body += c;
    if (req.url.endsWith('/models')) { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ data: [{ id: 'faux-modele' }, { id: 'faux-modele-2' }] })); }
    if (!req.url.endsWith('/chat/completions')) { res.writeHead(404); return res.end(); }
    stats.appels++;
    const j = JSON.parse(body || '{}');
    stats.derniers.push(j); if (stats.derniers.length > 20) stats.derniers.shift();
    const users = (j.messages || []).filter(m => m.role === 'user');
    const dernier = String(users.at(-1)?.content || '');
    const dejaOutil = (j.messages || []).at(-1)?.role === 'tool';
    let texte = 'pong';
    if (/LENT/.test(dernier) && !dejaOutil) {
      // 30 s de « réflexion » : l'arrêt doit couper la requête avant.
      let coupe = false; res.on('close', () => { if (!res.writableEnded) coupe = true; });
      if (j.stream) { res.writeHead(200, { 'content-type': 'text/event-stream' }); for (let i = 0; i < 60 && !coupe; i++) { res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: '.' } }] })}\n\n`); await sleep(500); } if (!coupe) { res.write('data: [DONE]\n\n'); res.end(); } return; }
      for (let i = 0; i < 60 && !coupe; i++) await sleep(500);
      if (coupe) return;
      texte = 'fini lentement';
    }
    const mo = dernier.match(/OUTIL:(\w+):(\{.*\})/);
    if (mo && !dejaOutil && j.tools) {
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: '', tool_calls: [{ id: 'call_' + stats.appels, type: 'function', function: { name: mo[1], arguments: mo[2] } }] } }], usage: { prompt_tokens: 100, completion_tokens: 5 } }));
    }
    if (dejaOutil) texte = 'résultat outil : ' + String((j.messages || []).at(-1).content).slice(0, 200);
    // « REPONDS:<base64> » → répond exactement ce texte (réponse riche : composants du chat, liens, fichiers cités).
    const rep = dernier.match(/REPONDS:([A-Za-z0-9+/=]+)/); if (rep && !dejaOutil) texte = Buffer.from(rep[1], 'base64').toString('utf8');
    if (j.stream) {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: texte } }] })}\n\n`);
      res.write(`data: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 100, completion_tokens: 2 } })}\n\ndata: [DONE]\n\n`);
      return res.end();
    }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: texte } }], usage: { prompt_tokens: 100, completion_tokens: 2 } }));
  });
  return new Promise(ok => srv.listen(port, '127.0.0.1', () => ok({ stats, close: () => srv.close() })));
}
