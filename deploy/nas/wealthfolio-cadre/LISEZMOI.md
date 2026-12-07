# Wealthfolio dans Jacquard (Bourse › Portefeuille) : relais :8446 et habillage

Copie de référence des fichiers en service dans `/volume1/docker/apps/wealthfolio/` sur le NAS.

## Chemin

Jacquard (`https://nas.exemple.ts.net:8444`) affiche Wealthfolio dans un cadre :

`tailscale serve :8446` → `127.0.0.1:8089` → conteneur `wealthfolio-cadre` (Caddy 2.11.7, ce `Caddyfile.cadre`) → `wealthfolio:8088`.

L'accès direct `http://100.64.0.10:8088` ne passe pas par ce relais : il garde l'apparence d'origine.

## Ce que fait le relais

1. `frame-ancestors` : autorise seulement Jacquard (:8444) à afficher Wealthfolio dans un cadre.
2. Habillage (02/12) : la page d'accueil de Wealthfolio charge la feuille externe `/splash.css`. Le relais sert à sa place
   `cadre/jacquard-cadre.css`, qui réimporte l'originale (`/splash-origine.css` → `/splash.css` de Wealthfolio) puis :
   - masque la barre latérale d'icônes (`.app-shell > .scan-hide-target`) : Jacquard met sa navigation au-dessus du cadre
     (boutons `NAV_WF` de `web/bourse.js`) ;
   - impose les couleurs du thème « Sombre » de Jacquard (variables `--background`, `--card`… en `!important`) et sa police.

Pourquoi ce choix plutôt qu'une réécriture de la page (module Caddy `replace-response`, image à construire) ou une copie
modifiée de `index.html` : rien n'est réécrit ni copié, l'image Caddy reste standard, et une mise à jour de Wealthfolio
(nouveaux fichiers `assets/*`) n'exige rien. Si un jour Wealthfolio ne charge plus `/splash.css`, l'habillage disparaît
simplement (barre latérale de retour), rien ne casse.

## Installer / mettre à jour

```sh
cd /volume1/docker/apps/wealthfolio
cp <ce dossier>/Caddyfile.cadre Caddyfile.cadre
mkdir -p cadre && cp <ce dossier>/cadre/jacquard-cadre.css cadre/
# docker-compose.yml, service wealthfolio-cadre, volumes :
#   - ./Caddyfile.cadre:/etc/caddy/Caddyfile:ro
#   - ./cadre:/srv/jacquard:ro
docker compose up -d wealthfolio-cadre
```

Changer seulement la feuille de style : remplacer `cadre/jacquard-cadre.css`, rien à redémarrer (servie en `no-cache`).

« Ouvrir à part » (icône à droite des boutons) mène à l’accès direct :8088 (champ `url_apart` de config/modules-externes.yaml) : là, Wealthfolio garde sa barre latérale.

## Retour arrière

Sauvegarde du 02/12 : `/volume1/docker/apps/wealthfolio/_sauvegarde-20261202-0002/` (Caddyfile.cadre et docker-compose.yml d'avant).

```sh
cd /volume1/docker/apps/wealthfolio
cp _sauvegarde-20261202-0002/Caddyfile.cadre _sauvegarde-20261202-0002/docker-compose.yml .
docker compose up -d wealthfolio-cadre
```
