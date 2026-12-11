# Déploiement Resto’MAX sur Supabase + Vercel

Ce guide explique comment initialiser la base PostgreSQL sur **Supabase** et déployer l’application **Resto’MAX** sur **Vercel**.

---

## 1. Concevoir et initialiser la base de données sur Supabase

1. Créez un nouveau projet sur [Supabase](https://supabase.com/dashboard).
2. Ouvrez **SQL Editor** dans votre projet Supabase.
3. Copiez puis exécutez le contenu du fichier `supabase/schema.sql` :
   - Crée les **29 tables** multi-tenant (`tenants`, `restaurants`, `users`, `menu_items`, `menu_item_recipes`, `orders`, `payments`, `stocks`, etc.).
   - Configure les index de performance et le trigger `trg_restaurants_sync_tenant`.
   - Active **Row Level Security (RLS)** sur toutes les tables métier avec la fonction `public.current_tenant_id()`.
   - Ajoute `orders`, `order_items`, `dining_tables`, `stocks` et `notifications` à la publication `supabase_realtime`.
4. (Optionnel — données de démonstration) Exécutez ensuite `supabase/seed.sql` dans **SQL Editor**.
5. Récupérez vos identifiants dans **Project Settings > API** et **Project Settings > Database (Connection String - Transaction Pooler, port 6543)** :
   - `SUPABASE_URL` / `VITE_SUPABASE_URL`
   - `SUPABASE_ANON_KEY` / `VITE_SUPABASE_ANON_KEY`
   - `SUPABASE_SERVICE_ROLE_KEY`
   - `SUPABASE_DB_URL` / `DATABASE_URL` (avec `?sslmode=require`)

> **Alternative CLI / Knex** : vous pouvez également exécuter les migrations Knex sur votre base PostgreSQL Supabase :
> ```bash
> DATABASE_CLIENT=pg DATABASE_URL="postgresql://postgres.[REF]:[PASS]@aws-0-eu-west-1.pooler.supabase.com:6543/postgres" DATABASE_SSL=true bun run migrate:latest
> ```

---

### Rôle PostgreSQL applicatif (obligatoire)

Le compte utilisé par `DATABASE_URL` ou `SUPABASE_DB_URL` doit être un rôle dédié sans privilège `SUPERUSER` ni `BYPASSRLS`. Le serveur vérifie ces attributs au démarrage et refuse un rôle trop privilégié. N'utilisez pas le compte administrateur `postgres` / `supabase_admin` pour les connexions applicatives.

Exemple à exécuter depuis un compte d'administration (remplacez le mot de passe) :

```sql
CREATE ROLE restomax_app LOGIN PASSWORD 'REMPLACER_PAR_UN_SECRET_LONG'
  NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
GRANT CONNECT ON DATABASE postgres TO restomax_app;
GRANT USAGE, CREATE ON SCHEMA public TO restomax_app;
```

Sur une base existante, accordez aussi les droits de lecture/écriture requis sur les objets métier et vérifiez que les tables RLS ont bien `ENABLE ROW LEVEL SECURITY` et `FORCE ROW LEVEL SECURITY`.

---
 
## 2. Déployer sur Vercel

1. Connectez ce dépôt à [Vercel](https://vercel.com/new) (ou exécutez `vercel --prod`).
2. Le fichier `vercel.json` configure automatiquement :
   - Le build frontend Vite (`bun run build` → `dist/`).
   - La fonction Serverless Node (`/api/index.ts`) gérant `/api/*`, `/robots.txt` et `/sitemap.xml`.
   - La réécriture des routes SPA (`/app/*`, `/q/*`, `/superadmin/*`, pages marketing) vers `/index.html`.
3. Ajoutez les variables d’environnement suivantes dans **Vercel > Settings > Environment Variables** :
   - `APP_URL` = `https://votre-domaine.vercel.app`
   - `JWT_SECRET` = secret aléatoire robuste (64+ caractères)
   - `DATABASE_CLIENT` = `pg`
   - `DATABASE_URL` / `SUPABASE_DB_URL` = URI Transaction Pooler Supabase
   - `DATABASE_SSL` = `true`
   - `SUPABASE_URL` & `VITE_SUPABASE_URL`
   - `SUPABASE_ANON_KEY` & `VITE_SUPABASE_ANON_KEY`
   - `SUPABASE_SERVICE_ROLE_KEY`
   - (Optionnel) `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`
4. Vérifiez le déploiement via `GET https://votre-domaine.vercel.app/api/health` :
   - `"supabaseConfigured": true`
   - `"supabaseRealtimeReady": true`
   - `"postgresConnected": true`

---

## 3. Architecture d'accès aux données en production

- **PostgreSQL / Supabase source de vérité unique** : tous les repositories métier (`authRepository`, `publicRepository`, `restaurantRepository`, `superadminRepository`) et services exécutent leurs requêtes de manière asynchrone via Knex (`pg` en production, `sqlite3` uniquement en développement local/test). En production (`NODE_ENV=production` ou `VERCEL`), SQLite est bloqué par défaut (`ALLOW_SQLITE_IN_PROD` absent).
- **Isolation multi-tenant (RBAC + RLS PostgreSQL)** : contexte transactionnel `runWithTenantContext` définissant `app.current_tenant_id`, `app.current_global_role` et `app.bypass_rls` via `SET LOCAL`, complété par les politiques RLS de `supabase/schema.sql` et le contrôle strict côté contrôleurs/services.
- **Temps réel multi-instances** : bus `LISTEN/NOTIFY` PostgreSQL (`src/server/ws.ts`) pour serveurs Node multi-instances, combiné à `Supabase Realtime` côté client pour les déploiements serverless Vercel.

