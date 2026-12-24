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

## Plusieurs entreprises

Mettez `SIGNUPS=open` dans `.env` : tout le monde peut alors créer un compte. Chaque compte a ses clés, ses discussions et ses réglages. Vous devenez responsable des données des autres : lisez [les règles](REGLES.md). Avec `ANTHROPIC_API_KEY` dans `.env`, c'est vous qui payez l'IA de tous les comptes.

## Sauvegarder

Tout est dans le volume `donnees` : la base `setter.db` et la clé `secret.key`. Gardez les deux ensemble, en lieu sûr. Sans `secret.key`, il faut rebrancher Zernio et l'IA.

## Mettre à jour

Remplacez les fichiers, puis relancez `docker compose up -d --build`. Les données restent.
