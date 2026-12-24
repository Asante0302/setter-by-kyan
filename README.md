# Setter by Kyan

**Un agent WhatsApp qui répond à vos demandes et cale les rendez-vous dans votre agenda.** Gratuit, open source, installé chez vous.

[Read this in English](README.en.md)

![Une discussion menée par l'agent](docs/discussion.png)

## Ce qu'il fait

1. Quelqu'un remplit votre formulaire et coche la case d'accord.
2. L'agent lui écrit sur WhatsApp une minute plus tard.
3. Il pose une seule question, puis propose un créneau libre de votre agenda.
4. La personne dit oui : le rendez-vous est posé dans l'agenda, puis confirmé.
5. Pas de réponse, un refus, une plainte ? La personne arrive dans votre liste « à rappeler », avec la raison.

## Essayer sans rien brancher

Il faut [Node.js](https://nodejs.org) 22.13 ou plus.

```
npm install
npm run demo
```

Ouvrez http://127.0.0.1:3000 et cliquez sur « Se connecter ». Les prospects, WhatsApp et l'IA sont faux.

## L'installer pour de vrai

```
npm install
npm start
```

Ouvrez http://127.0.0.1:3000, puis suivez les étapes à l'écran :

| Étape | Ce que vous faites | Il vous faut |
|---|---|---|
| 1. Zernio | Un clic, puis « Authorize » | Un compte [Zernio](https://zernio.com) (2 comptes reliés gratuits) |
| 2. WhatsApp et agenda | Vous les choisissez dans la liste | L'application WhatsApp **Business** pour garder votre numéro |
| 3. Votre fiche | Vous décrivez votre entreprise | 5 minutes |
| 4. L'IA | Vous collez une clé | Une clé [Claude](https://platform.claude.com/settings/keys) |
| 5. L'essai | Vous jouez le client | Rien ne part |
| 6. Les messages | WhatsApp relit vos 5 modèles | 24 h au plus |
| 7. Les demandes | Vous copiez le lien du formulaire | Une pub, un site, une bio |

Il n'y a pas de webhook à régler : l'app va lire les réponses toute seule.

**L'ordinateur doit rester allumé** pour que l'agent réponde. Pour qu'il tourne tout le temps et que votre formulaire s'ouvre depuis internet, mettez-le [sur un serveur](docs/EN-LIGNE.md).

## Ce que ça coûte

L'app est gratuite. Vous payez vos propres comptes : Zernio au-delà de 2 comptes reliés, Meta pour les modèles WhatsApp, Anthropic pour l'IA. Les prix changent, regardez [celui de Zernio](https://zernio.com/pricing) et [celui de Claude](https://claude.com/pricing).

## Ce qui est permis, ce qui ne l'est pas

Lisez [les règles](docs/REGLES.md) avant d'allumer l'agent. En bref :

- Vous écrivez **seulement** à quelqu'un qui a accepté. Pas de fichier acheté, pas de prospection à froid.
- Un « stop » est définitif. L'app le bloque dans le code.
- L'agent dit la vérité si on lui demande s'il est une IA.
- Vous pouvez utiliser, modifier et vendre ce code, en gardant la licence.

## Ce qu'il faut savoir

- Version 0.1. Les essais automatiques passent avec un faux Zernio. **Aucun vrai numéro WhatsApp n'a encore été branché** : commencez avec votre propre téléphone.
- L'agent parle français.
- Il ne lit ni les vocaux ni les images. Il demande de l'écrire.
- Le code vérifie chaque réponse avant l'envoi (prix, lien, créneau inventé), mais une IA peut se tromper. Relisez les premières discussions.

## Pour modifier

`npm test` lance les essais. Les consignes de l'agent sont dans [`src/prompt.md`](src/prompt.md). `node scripts/scenarios.js` rejoue 19 conversations avec la vraie IA (il faut `ANTHROPIC_API_KEY`).

## Licence

[MIT](LICENSE), Kyan Brew-Smith. Crédits dans [NOTICE.md](NOTICE.md).
