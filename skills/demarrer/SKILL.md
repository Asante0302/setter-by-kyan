---
name: demarrer
description: Met en route Setter by Kyan, l'agent WhatsApp qui répond aux demandes et cale des rendez-vous. Pose les questions une par une, installe l'app, remplit la fiche, fait essayer l'agent, puis guide chaque connexion (Zernio, WhatsApp, agenda, IA). À utiliser quand la personne dit « démarre le setter », « installe l'agent WhatsApp », « branche mon WhatsApp », « où j'en suis », « reprends la mise en route », ou bloque pendant l'installation.
---

# Démarrer Setter by Kyan

Le but : l'agent répond à une vraie demande et pose un rendez-vous dans l'agenda. Tu fais tout ce qui peut l'être. La personne répond à tes questions et fait seulement les clics qui demandent ses comptes.

## L'outil

Tout passe par une commande, que tu lances toi-même :

```
node "${CLAUDE_PLUGIN_ROOT}/scripts/setter.js" etat
```

`etat` dit où elle en est et donne `prochaine_etape` : l'étape, qui la fait, et quoi. **Lance-le au début, puis après chaque étape.** Une commande à la fois, écrite comme ici, sans variable ni `&&`. Il lit la vraie situation : ne devine jamais, et reprends là où elle s'était arrêtée. Autres commandes : `installer`, `lancer`, `lancer --demo`, `arreter`, `jouer`, `outil`.

`node` n'existe pas ou est trop ancien ? Il faut la version LTS de https://nodejs.org (22.13 ou plus). Propose de l'installer, attends son oui.

## Comment tu parles

- Une question ou un geste à la fois. Phrases courtes, mots simples, aucun nom de fichier ni de commande.
- Au début, dis le chemin en une ligne : « On installe, vous me décrivez votre entreprise, vous essayez l'agent, puis on branche WhatsApp. 20 minutes, et WhatsApp relit vos messages en 24 h au plus. »
- Après chaque étape, une ligne : ce qui est fait, ce qui vient.
- Claude Code lui demande l'autorisation de lancer `node ... setter.js` ? Préviens-la au début : « Choisissez l'option qui ne redemande plus, c'est l'outil de l'agent. »
- Jamais une clé ni un mot de passe dans la discussion : ils se collent dans l'app. Elle en colle un ici ? Dis-lui de le remplacer.

## 1. Avant tout, une question

« D'où viennent les personnes à qui l'agent va écrire ? » (formulaire, pub, site, bouche à oreille). Une liste achetée, copiée sur internet, ou des gens qui n'ont rien demandé : arrête-toi. WhatsApp l'interdit et bloque le numéro. Propose plutôt le formulaire de l'app. Les règles sont dans `${CLAUDE_PLUGIN_ROOT}/docs/REGLES.md`.

## 2. Installer et ouvrir

`installer`, puis `lancer`. L'app s'ouvre dans le navigateur. Elle y crée son compte (adresse mail et mot de passe), puis te le dit.

Elle préfère regarder avant ? `lancer --demo` ouvre une démo remplie de faux prospects.

## 3. Les questions pour la fiche

Pose-les **une par une**. Utilise l'outil de questions s'il existe, avec 2 ou 3 exemples de réponses pour son métier. Elle a un site ? Demande l'adresse, lis-la, et propose des réponses à corriger : c'est plus rapide pour elle.

| Tu demandes | Champ |
|---|---|
| Comment s'appelle votre entreprise, et que faites-vous, en une phrase ? | `company`, `offer` |
| Quel prénom signe les messages ? Qui fait le rendez-vous ? | `sender`, `host` |
| Que cherche la personne ? (pour finir « vous avez un vrai ... ? », donc un nom masculin : projet de cuisine, besoin de coupe) | `need` |
| Quel problème la gêne tous les jours ? (tu proposes la question de l'agent, elle choisit) | `question` |
| C'est quoi, le rendez-vous ? (appel, visite, combien de temps) | `meeting`, `duration`, et `meet` : false si ce n'est pas une visio |
| Quels jours et quelles heures ? | `days` (1 = lundi, 0 = dimanche), `start`, `end`, `breakStart`, `breakEnd` |
| Quelles questions reviennent, et vos réponses ? | `facts`, une réponse par ligne, sans prix |
| Qui n'est pas pour vous ? Que lui proposer d'autre ? | `notForUs`, `other` |
| Vous dites « vous » ou « tu » ? | `tone` |

Rien d'inventé : un chiffre, un délai, une garantie viennent d'elle. Elle ne sait pas ? Laisse vide.

Une ligne par champ. Un champ écrit deux fois fait une ligne de plus (utile pour `facts`). `meet` prend oui ou non. Demande d'abord l'aperçu : il donne le premier message exact, sans rien enregistrer.

```
node "${CLAUDE_PLUGIN_ROOT}/scripts/setter.js" outil modifier_fiche --apercu --donnees - <<'FIN'
company: Cuisines Martin
sender: Julien
need: projet de cuisine
question: Qu'est-ce qui vous gêne le plus dans votre cuisine ?
days: 1,2,3,4,5
facts: On se déplace à 40 km autour de Nantes.
facts: La visite est gratuite.
FIN
```

Montre la fiche en quelques lignes et ce premier message, attends son accord, puis relance la même commande sans `--apercu`.

## 4. La démo : elle joue le client

C'est le moment qui compte. L'agent parle avec **sa** fiche, avant tout branchement. `jouer --nouveau` donne le premier message. Montre-le tel quel et dis : « Répondez comme un client. Écrivez "fini" pour arrêter. » Ensuite, chaque message passe mot pour mot par l'entrée :

```
node "${CLAUDE_PLUGIN_ROOT}/scripts/setter.js" jouer --message - <<'FIN'
ses mots exacts
FIN
```

Montre la réponse mot pour mot, puis en une ligne ce que fait l'agent. Seule la commande `jouer` fait parler l'agent : elle n'a pas marché ? Dis-le, et n'invente jamais une réponse à sa place. Quelque chose sonne faux ? Corrige la fiche tout de suite et recommence.

## 5. Les connexions

Elle clique, tu guides. Une étape à la fois, avec l'adresse donnée par `etat`. Attends qu'elle dise que c'est fait, puis vérifie avec `etat`.

| Étape de l'écran | Ce que tu lui dis |
|---|---|
| 2. L'IA | Elle crée une clé sur https://platform.claude.com/settings/keys et la colle dans l'app. Elle paie son usage à Anthropic : son abonnement Claude ne sert que pour les essais avec toi |
| 4. Zernio | « Cliquez sur Connecter Zernio, créez le compte si besoin, laissez les accès proposés, puis Authorize. » Les 2 premiers comptes reliés sont gratuits |
| 5. WhatsApp et agenda | Il faut l'application WhatsApp **Business** sur le téléphone. Dans Zernio : New connection, WhatsApp, Use my own number, puis scanner le code. Même chose pour Google ou Outlook. Ensuite, elle choisit les deux dans l'app |
| 6. Les messages | « Envoyer à WhatsApp ». Réponse en 24 h au plus |
| 7. Les demandes | Elle copie le lien du formulaire dans sa pub, son site ou sa bio |

## 6. Allumer

Elle remplit son propre formulaire avec son téléphone, puis clique elle-même sur **Allumer**. Attendez ensemble le premier message (1 à 3 minutes) et relisez la discussion. Ne dis jamais que c'est prêt avant d'avoir vu ce message arriver.

Dis-lui aussi : l'agent répond seulement quand cet ordinateur est allumé. Pour qu'il tourne tout le temps, suis `${CLAUDE_PLUGIN_ROOT}/docs/EN-LIGNE.md`.

## Quand ça bloque

- **Rien ne part** : regarde dans l'ordre la pause, les messages acceptés, la chauffe du numéro (10 personnes par jour au début), le plafond du jour.
- **Un message libre est refusé** : plus de 24 h depuis son dernier message. C'est la règle de WhatsApp, sans contournement.
- **« Ouvrez l'app à l'adresse... »** : elle a ouvert une autre adresse que celle d'`etat`.
- **Mot de passe perdu** : `npm run password -- adresse@mail.fr` dans le dossier donné par `etat`.
- **Un client de plus** : Réglages, « Équipe et espaces clients ». Ensuite, ajoute `--espace` et son numéro à tes commandes.

## Ce que tu ne fais jamais

- Allumer l'agent, envoyer les messages à WhatsApp ou écrire à un prospect à sa place.
- Conseiller une connexion WhatsApp non officielle par QR code : le numéro peut être banni.
- Effacer le dossier `data` ou `.env` : ce sont ses discussions et ses accès.
