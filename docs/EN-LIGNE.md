# Mettre l'agent sur un serveur

Il faut un serveur avec [Docker](https://docs.docker.com/engine/install/) et un nom de domaine qui pointe dessus.

1. Copiez le dossier sur le serveur.
2. Copiez `.env.example` en `.env`, puis remplissez `PUBLIC_URL` avec votre adresse, par exemple `https://agent.exemple.fr`.
3. Lancez `docker compose up -d --build`.
4. Mettez un serveur https devant. Avec [Caddy](https://caddyserver.com), deux lignes suffisent dans le `Caddyfile` :

```
agent.exemple.fr {
  reverse_proxy 127.0.0.1:3000
}
```

5. **Ouvrez l'adresse tout de suite et créez votre compte.** Le premier arrivé est le propriétaire, ensuite les inscriptions se ferment.

## Plusieurs clients

Vous gérez l'agent de vos clients ? Réglages, « Équipe et espaces clients » : un espace par client, puis un lien d'invitation. Un lecteur voit les discussions et les chiffres de son espace. Un membre peut aussi répondre et rappeler. Un responsable règle tout. Votre nom, votre logo et vos couleurs se règlent au même endroit.

`SIGNUPS=open` dans `.env` ouvre les inscriptions à tout le monde. Vous devenez responsable des données des autres : lisez [les règles](REGLES.md). Avec `ANTHROPIC_API_KEY` dans `.env`, c'est vous qui payez l'IA de tous les espaces.

## Mot de passe perdu

`docker compose exec setter node scripts/password.js adresse@mail.fr` affiche un nouveau mot de passe.

## Sauvegarder

Tout est dans le volume `donnees` : la base `setter.db` et la clé `secret.key`. Gardez les deux ensemble, en lieu sûr. Sans `secret.key`, il faut rebrancher Zernio et l'IA.

## Mettre à jour

Remplacez les fichiers, puis relancez `docker compose up -d --build`. Les données restent. Faites une sauvegarde avant.
