# Resto’MAX — Plateforme SaaS Multi-Tenant de Gestion de Restaurants

Application SaaS complète destinée à la restauration (marché ivoirien & UEMOA — devise **FCFA / XOF**, fuseau **`Africa/Abidjan`**) : caisse POS avec mode hors-ligne, affichage cuisine KDS, prise de commande QR à table, boutique Click & Collect / Livraison, gestion des stocks et fiches techniques, comptabilité & clôture Z, paiements en ligne universels (Wave, Orange Money, MTN MoMo, Carte) et console Super-Admin.

---

## Architecture technique

- **Frontend** : React 19, TypeScript, Vite, Tailwind CSS v4, `react-router-dom`, `i18next` (`fr` / `en`), PWA + mode POS hors-ligne (`IndexedDB` + repli `localStorage`).
- **Backend** : Node.js, Express, TypeScript (`server.ts` + `src/server/app.ts`), journalisation JSON structurée (`src/server/logger.ts`), en-têtes `X-Request-Id`.
- **Base de données** :
  - **Production** : PostgreSQL / Supabase via Knex (`DATABASE_CLIENT=pg`) avec pool dimensionné pour serveur Node ou Vercel Serverless, RLS multi-tenant (`runWithTenantContext` → `SET LOCAL app.current_tenant_id`), et migrations réversibles (`src/server/migrations/`).
  - **Développement / Test** : SQLite (`sqlite3` via Knex `:memory:` ou fichier `./data/restomax.db`). SQLite est refusé automatiquement si `NODE_ENV=production` ou `VERCEL` est actif.
- **Temps réel & scalabilité** :
  - Bus WebSocket multi-instances (`src/server/ws.ts`) synchronisé via PostgreSQL `LISTEN/NOTIFY` (`restomax_ws_events`), avec limitation par restaurant/utilisateur et heartbeat.
  - Double diffusion navigateur via **Supabase Realtime** sur environnement serverless Vercel.
- **Paiements & sécurité financière** :
  - Passerelle de paiement en ligne universelle (`src/server/services/paymentGatewayService.ts`), vérification serveur stricte des montants, signature HMAC-SHA256 constant-time (`x-payment-signature`), table `payment_webhook_events` + idempotence, blocage des paiements simulés en production.

---

## Démarrage local

1. Copier `.env.example` vers `.env` et renseigner les variables nécessaires (`JWT_SECRET`, et pour PostgreSQL `DATABASE_CLIENT=pg` + `DATABASE_URL`).
2. Installer les dépendances :
   ```bash
   bun install --frozen-lockfile
   ```
3. Appliquer les migrations de base de données :
   ```bash
   bun run migrate:latest
   ```
4. Lancer le serveur de développement (API + Vite sur le port `3000`) :
   ```bash
   bun run dev
   ```

---

## Variables d'environnement critiques (Production)

Voir `.env.example` pour la liste complète :
- `NODE_ENV=production`
- `APP_URL` : URL HTTPS publique (sans slash final)
- `JWT_SECRET` : secret aléatoire >= 64 caractères
- `APP_ENCRYPTION_KEY` : clé distincte de 32 octets en hexadécimal (64 caractères) pour le chiffrement AES-256-GCM des secrets en base
- `DATABASE_CLIENT=pg`, `DATABASE_URL` (ou `SUPABASE_DB_URL`), `DATABASE_SSL=true`
- `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`
- `PAYMENT_MODE=TEST`, `PAYMENT_GATEWAY_PROVIDER=UNIVERSAL_API` (configuration par défaut à conserver ; ne passer en `LIVE` qu'après autorisation explicite et validation complète), `PAYMENT_GATEWAY_API_URL`, `PAYMENT_PUBLIC_KEY`, `PAYMENT_SECRET_KEY`, `PAYMENT_WEBHOOK_SECRET`
- `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`


### Rechiffrement des secrets historiques (procédure contrôlée)

Le script `src/server/scripts/reencryptHistoricalSecrets.ts` est en **simulation par défaut** et n'affiche jamais les valeurs des secrets.

1. Réaliser une sauvegarde PostgreSQL au format custom :
   ```bash
   pg_dump "$DATABASE_URL" --format=custom --no-owner --file="$BACKUP_FILE"
   pg_restore --list "$BACKUP_FILE" >/dev/null
   ```
2. Restaurer cette sauvegarde dans une base isolée et vérifier son intégrité avant toute écriture.
3. Avec `DATABASE_CLIENT=pg` et `APP_ENCRYPTION_KEY` correctement configurés, lancer la simulation :
   ```bash
   bunx tsx src/server/scripts/reencryptHistoricalSecrets.ts
   ```
4. Après validation indépendante de la sauvegarde/restauration, lancer explicitement l'écriture :
   ```bash
   bunx tsx src/server/scripts/reencryptHistoricalSecrets.ts --apply --backup-file="$BACKUP_FILE" --backup-verified
   ```

Le mode écriture refuse SQLite, exige l'archive vérifiable et une confirmation explicite de sa restauration testée. Les mises à jour sont transactionnelles et conditionnées à la valeur d'origine afin d'éviter d'écraser une modification concurrente. Le script vérifie ensuite que chaque valeur est bien chiffrée et déchiffrable. Ne pas exécuter cette procédure pendant un incident de paiement ou une opération de maintenance non planifiée.

---

## Rôle PostgreSQL de l'application

En production, Resto’MAX refuse de démarrer si le compte PostgreSQL de l'application est `SUPERUSER` ou possède `BYPASSRLS`. Utilisez un rôle dédié, sans ces privilèges, et conservez `FORCE ROW LEVEL SECURITY` sur les tables métier.

Exemple de création (à exécuter avec un compte d'administration PostgreSQL) :

```sql
CREATE ROLE restomax_app LOGIN PASSWORD 'REMPLACER_PAR_UN_SECRET_LONG'
  NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
GRANT CONNECT ON DATABASE postgres TO restomax_app;
GRANT USAGE, CREATE ON SCHEMA public TO restomax_app;
```

Pour une base existante, attribuez au rôle applicatif les droits nécessaires sur les tables, séquences et fonctions de l'application, puis vérifiez que les politiques RLS sont activées et forcées. N'utilisez jamais le compte administrateur Supabase/PostgreSQL comme compte de connexion de l'application.

---
 
## Migrations, Sauvegarde & Plan de reprise (DR)

### Migrations Knex
```bash
# Appliquer toutes les migrations en attente
npm run migrate:latest

# Revenir d'un cran en arrière (migration réversible down)
npm run migrate:rollback

# Migrer des données historiques SQLite vers PostgreSQL / Supabase
DATABASE_CLIENT=pg DATABASE_URL="..." npm run migrate:sqlite-to-pg
```

### Sauvegarde & Restauration PostgreSQL / Supabase
1. **Sauvegardes automatiques** : activer les sauvegardes quotidiennes Supabase (ou `pg_dump --format=custom --no-owner` planifié).
2. **Avant toute migration majeure** : exporter un snapshot :
   ```bash
   pg_dump "$DATABASE_URL" --format=custom --file="backup-restomax-$(date +%Y%m%d-%H%M%S).dump"
   ```
3. **Procédure de restauration** :
   - Mettre `maintenance_mode=true` dans les paramètres plateforme ou couper le trafic écriture.
   - Restaurer avec `pg_restore --clean --if-exists --dbname="$DATABASE_URL" backup.dump`.
   - Vérifier `/api/health` (`dbConnected: true`, `postgresConnected: true`).

---

## Tests & CI/CD

Le dépôt utilise exclusivement **GitHub Actions** (`.github/workflows/ci.yml`) et **Bun** comme gestionnaire de dépendances, avec le verrouillage `bun.lock`.

Commandes locales :
```bash
bun install --frozen-lockfile
bun run lint
bun run test:unit
bun run test:auth
bun run build
bun run test:e2e
```

Le job PostgreSQL démarre une base de test et utilise un rôle applicatif limité (sans `SUPERUSER` ni `BYPASSRLS`) pour vérifier l'isolation réelle entre deux restaurants. Les secrets de production ne sont pas nécessaires pour cette suite.
