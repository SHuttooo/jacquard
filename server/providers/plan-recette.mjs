import {writeFileSync} from 'node:fs';
export const MODELE_PLAN_RECETTE = 'gpt-6.2-sol';
export const CONSIGNE_PLAN_RECETTE = 'Lis maintenant le plan de ce fil en appelant une seule fois l’outil MCP Jacquard plan_du_fil avec exactement {"action":"voir"}. Si cet outil est différé, appelle utiliser_outil avec {"nom":"plan_du_fil","arguments":{"action":"voir"}}. Ne crée ni plan, ni étape, ni fichier. Réponds brièvement après la lecture.';
export function estConsignePlan(input) {
    if (!Array.isArray(input) || input.length !== 1 || input[0].type !== 'text')
        return false;
    let texte = input[0].text;
    const messages = [...String(texte || '').matchAll(/(?:^|\n)<nouveau_message>\n([\s\S]*?)\n<\/nouveau_message>(?=\n|$)/g)];
    if (messages.length > 1)
        return false;
    texte = (messages[0]?.[1] ?? texte).replace(/^\[relais:test\]\n/, '');
    return texte === CONSIGNE_PLAN_RECETTE || (!messages.length && texte.startsWith(CONSIGNE_PLAN_RECETTE + '\n\n<etat_actuel>\n'));
}

// Réservation atomique avant transfert de turn/start. Le fichier ne se réarme jamais.
export function consommerTicketPlan(fichier, {fil, effort, input}) {
    if (effort !== 'low' || !estConsignePlan(input)) throw Error('Tour différent de plan voir Sol low');
    writeFileSync(fichier + '.consomme', JSON.stringify({le: new Date().toISOString(), fil}), {flag:'wx',mode:0o600});
}
