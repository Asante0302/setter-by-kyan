# Setter by Kyan

**Un agent WhatsApp qui répond à vos demandes et cale les rendez-vous dans votre agenda.** Gratuit, open source, installé chez vous.

[Read this in English](README.en.md)

![Une discussion menée par l'agent](docs/discussion.png)

## Ce qu'il fait

1. Quelqu'un remplit votre formulaire et coche la case d'accord.
2. L'agent lui écrit sur WhatsApp une à trois minutes plus tard.
3. Il demande ce qui la gêne, puis propose un créneau libre de votre agenda, jusqu'à 60 jours à l'avance.
4. La personne dit oui : le rendez-vous est posé dans l'agenda, puis confirmé.
5. Pas de réponse, un refus, une plainte ? La personne arrive dans votre liste « à rappeler », avec la raison.

Et aussi :

| Vous voulez | L'app le fait |
|---|---|
| Recevoir les demandes de vos pubs | Formulaires instantanés de Meta et de Google, lien de formulaire, Make, Zapier, n8n |
| Répondre à ceux qui écrivent en premier | Oui, si vous l'activez. Il se présente alors comme une IA |
| Une question différente par métier ou par pub | Une fiche par métier, choisie toute seule |
| Relancer | 0 à 5 relances : vous réglez le texte, les jours, les heures et le fichier joint |
| Envoyer un cas client, une vidéo, un vocal | Vous le déposez et vous dites quand l'envoyer |
| Répondre avec vos vraies infos | Vous collez votre offre et vos questions fréquentes |
| Protéger un numéro neuf | 10 personnes par jour au début, puis 20, puis 40 |
| Rattraper un absent | Vous cliquez « Absent », il propose un autre moment |
| Savoir ce qui marche | Demandes, réponses, rendez-vous, venus, signés, par campagne et par métier |
| Être prévenu | Par mail, dans Discord ou Slack, et dans le navigateur à chaque message si vous voulez |
| Relier votre CRM | Il reçoit chaque événement, et il peut renvoyer « venu », « absent », « signé » |
| Gérer plusieurs clients | Un espace par client, des invitations, votre nom, votre logo et vos couleurs |

## L'installer en une ligne

Il vous faut [Claude Code](https://claude.com/claude-code) et [Node.js](https://nodejs.org) 22.13 ou plus. Copiez cette ligne dans le Terminal (Mac, Linux) ou dans PowerShell (Windows) :

```
claude plugin install setter --marketplace Asante0302/setter-by-kyan; claude "/setter:demarrer"
```

Claude vous pose les questions une par une, installe l'app, remplit votre fiche, vous fait essayer l'agent, puis vous guide pour brancher WhatsApp. Vous arrêtez quand vous voulez : il reprend où vous en étiez.

La ligne n'est pas reconnue ? Mettez Claude Code à jour avec `claude update`, puis recommencez.

Déjà dans Claude Code ? Tapez `/plugin install setter --marketplace Asante0302/setter-by-kyan`, puis `/setter:demarrer`.

| La skill | Ce qu'elle fait |
|---|---|
| `/setter:demarrer` | Les questions, l'installation, les connexions, jusqu'au premier message |
| `/setter:essayer` | Vous jouez le client, l'agent répond. Rien à brancher, rien ne part |
| `/setter:regler` | Écrit vos fiches, essaie l'agent et lit vos chiffres |

Claude règle ce que l'agent dit. Il n'écrit à aucun prospect, n'allume pas l'agent et ne change pas à qui il écrit ni où partent les alertes : cela, vous le faites dans l'app. L'agent est sur un serveur ? Réglages, « Piloter depuis Claude » donne la commande pour le relier.

Pour mettre à jour : `claude plugin update setter@setter-by-kyan`, puis `/setter:demarrer`. Vos données ne bougent pas.

## Les 7 étapes de l'écran

| Étape | Ce que vous faites | Il vous faut |
|---|---|---|
| 1. Votre fiche | Vous décrivez votre entreprise, ou Claude le fait avec vous | 5 minutes |
| 2. L'IA | Vous collez une clé | Une clé [Claude](https://platform.claude.com/settings/keys) |
| 3. L'essai | Vous jouez le client | Rien ne part |
| 4. Zernio | Un clic, puis « Authorize » | Un compte [Zernio](https://zernio.com) (2 comptes reliés gratuits) |
| 5. WhatsApp et agenda | Vous les choisissez dans la liste | L'application WhatsApp **Business** pour garder votre numéro |
| 6. Les messages | WhatsApp relit vos modèles | 24 h au plus |
| 7. Les demandes | Vous copiez le lien du formulaire | Une pub, un site, une bio |

Il n'y a pas de webhook à régler : l'app va lire les réponses toute seule.

**L'ordinateur doit rester allumé** pour que l'agent réponde. Pour qu'il tourne tout le temps et que votre formulaire s'ouvre depuis internet, mettez-le [sur un serveur](docs/EN-LIGNE.md).

## Sans Claude Code

Téléchargez le dossier, puis lancez `npm install` et `npm start`. L'app s'ouvre sur http://127.0.0.1:3000. Pour une démo avec de faux prospects : `npm run demo`.

## Ce que ça coûte

L'app est gratuite. Vous payez vos propres comptes : Zernio au-delà de 2 comptes reliés, Meta pour les modèles WhatsApp, Anthropic pour l'IA. Les prix changent, regardez [celui de Zernio](https://zernio.com/pricing) et [celui de Claude](https://claude.com/pricing).

## Ce qui est permis, ce qui ne l'est pas

Lisez [les règles](docs/REGLES.md) avant d'allumer l'agent. En bref :

- Vous écrivez **seulement** à quelqu'un qui a accepté. Pas de fichier acheté, pas de prospection à froid.
- Un « stop » est définitif. L'app le bloque dans le code.
- L'agent dit la vérité si on lui demande s'il est une IA.
- Vous pouvez utiliser, modifier et vendre ce code, en gardant la licence.

## Ce qu'il faut savoir

- Version 0.3. Les essais automatiques passent avec un faux Zernio. **Aucun vrai numéro WhatsApp n'a encore été branché** : commencez avec votre propre téléphone.
- L'app passe par la voie officielle de WhatsApp, pas par un QR code détourné. Après 24 h de silence, seul un modèle accepté peut partir.
- Pour recevoir les alertes par mail, Zernio demande un moyen de paiement.
- L'installation en une ligne est essayée sur Linux. Sur Mac et Windows, dites-nous si quelque chose bloque.
- Pas d'agenda Apple : Google ou Outlook.
- Vous venez de la 0.1 ? Vos données restent. Reconnectez-vous, puis rebranchez Zernio pour utiliser les fichiers et les formulaires de pub.
- L'agent parle français.
- Il ne lit ni les vocaux ni les images. Il demande de l'écrire.
- Le code vérifie chaque réponse avant l'envoi (prix, lien, créneau inventé), mais une IA peut se tromper. Relisez les premières discussions.

## Pour modifier

`npm test` lance les essais. Les consignes de l'agent sont dans [`src/prompt.md`](src/prompt.md). `node scripts/scenarios.js` rejoue 29 conversations avec la vraie IA (avec `ANTHROPIC_API_KEY`, ou `AI_CLI=1` pour passer par Claude Code).

## Licence

[MIT](LICENSE), Kyan Brew-Smith. Crédits dans [NOTICE.md](NOTICE.md).
