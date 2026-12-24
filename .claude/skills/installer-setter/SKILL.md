---
name: installer-setter
description: Installe Setter by Kyan (l'agent WhatsApp qui répond aux demandes et cale des rendez-vous) et le met en route étape par étape. À utiliser quand la personne dit « installe le setter », « branche mon WhatsApp », « mets l'agent en ligne », « ajoute un client » ou bloque pendant la mise en route.
---

# Installer Setter by Kyan

Le but : l'agent répond à une vraie demande et pose un rendez-vous dans l'agenda. Un geste à la fois, dans l'ordre.

## Avant de commencer

1. Lis `README.md` et `docs/REGLES.md`.
2. Demande d'où viennent les demandes. Une liste achetée ou copiée sur internet ? Arrête-toi : WhatsApp l'interdit, et l'app aussi.
3. Vérifie `node --version` : 22.13 ou plus.

## Installer

1. `npm install`, puis `npm run demo` pour montrer l'app sans rien brancher. Sous Windows PowerShell, écris `npm.cmd` et une commande par ligne.
2. `npm start`, puis ouvrir http://127.0.0.1:3000 et créer le compte.
3. Pour que l'agent tourne tout le temps, suis `docs/EN-LIGNE.md`.

## Les 7 étapes de l'écran

La personne fait elle-même chaque connexion. Ne demande jamais une clé ou un mot de passe dans la discussion : ils se collent dans l'app.

| Étape | Ce que tu vérifies |
|---|---|
| Zernio | Elle a cliqué sur Authorize et laissé tous les accès proposés |
| WhatsApp et agenda | Le numéro est dans l'application WhatsApp **Business** |
| Fiche | Chaque fait vient d'elle. Utilise la skill `regler-setter` |
| IA | La clé marche |
| Essai | Au moins 3 discussions : un intéressé, « c'est combien ? », « c'est un robot ? » |
| Messages | Les modèles sont acceptés par WhatsApp (24 h au plus) |
| Demandes | Le formulaire s'ouvre, ou l'autre outil envoie bien l'accord |

Ensuite, elle allume l'agent elle-même et se met en premier prospect, avec son propre téléphone. Relis avec elle la première discussion.

## Un client de plus

Réglages, puis « Équipe et espaces clients » : un espace par client, avec son WhatsApp et son agenda. Invite le client comme lecteur (il regarde) ou comme membre (il répond aussi). Il ne règle rien.

## Quand ça bloque

- **« Votre connexion ne permet pas de... »** : déconnecter Zernio, puis le reconnecter en laissant tous les accès.
- **Rien ne part** : regarder dans l'ordre la pause, les modèles acceptés, la chauffe du numéro (10 personnes par jour au début), le plafond du jour.
- **Un message libre est refusé** : plus de 24 h depuis son dernier message. C'est la règle de WhatsApp, il n'y a pas de contournement.
- **Mot de passe perdu** : `npm run password -- adresse@mail.fr` sur la machine de l'app.

## Ce que tu ne fais jamais

- Allumer l'agent ou écrire à un prospect à sa place.
- Conseiller une connexion WhatsApp non officielle par QR code : le numéro peut être banni.
- Dire que c'est prêt sans avoir vu un vrai message arriver.
