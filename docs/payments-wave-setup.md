# Configuration Wave pour Resto’MAX

## État de l’intégration

L’adaptateur Wave natif crée une session Checkout, vérifie son état auprès de l’API Wave et traite les webhooks signés. Les tests automatisés utilisent des réponses simulées et l’origine HTTPS de production simulée ; l’intégration ne doit pas être déclarée validée en sandbox tant que les identifiants de test du compte marchand n’ont pas été fournis et testés.

## Configuration

Dans **Paramètres → Paiements** du restaurant :

1. Sélectionner **Wave (API native)**.
2. Dans **Secret**, enregistrer la clé API Wave (`wave_sn_test_…` pour les essais).
3. Dans **Webhook**, enregistrer le Signing Secret associé au webhook.
4. Laisser **Clé publique** et **URL de passerelle** vides : l’endpoint natif est fixé à `https://api.wave.com/v1`.

Dans le portail Wave Business, enregistrer l’URL de notification :

`<APP_URL>/api/public/webhooks/payments/wave`

Activer au minimum les événements `checkout.session.completed` et `checkout.session.payment_failed`. L’URL doit être publiquement accessible sans écran SSO ; si les domaines Vercel du projet sont protégés, utiliser un domaine personnalisé public ou ajuster la protection SSO. Le `wave_launch_url` doit être ouvert dans le navigateur du client, pas dans une WebView intégrée.

**Important :** dans cette version, les requêtes sortantes utilisent l’authentification Bearer par clé API. Ne pas activer la signature des requêtes API Wave tant que le champ et le mécanisme de signature sortante dédié ne sont pas ajoutés.

## Vérifications de sécurité

- La signature `Wave-Signature` est calculée sur le timestamp et le corps HTTP brut.
- Les notifications âgées de plus de cinq minutes ou datées de plus de trente secondes dans le futur sont rejetées.
- L’identifiant d’événement Wave est utilisé pour la déduplication ; un même identifiant avec un contenu différent est rejeté.
- Le montant et la devise XOF doivent être explicitement présents et correspondre au paiement attendu.
- `client_reference` transporte l’identifiant du restaurant et celui de la cible interne afin de retrouver le secret webhook du bon tenant.
- Un événement `checkout.session.payment_failed` reste non terminal : le client peut encore réessayer le paiement.

## Fournisseurs non activés

Orange Money et MTN MoMo restent désactivés dans l’interface et échouent volontairement en mode fermé. Leur activation attend les identifiants marchands, les spécifications contractuelles/callbacks et une validation sandbox distincte. Aucun appel générique HMAC ne doit être présenté comme une intégration native de ces fournisseurs.

## Mode de paiement

Le runtime de production reste verrouillé en mode TEST. Ne pas traiter de paiement réel tant que les identifiants LIVE, les vérifications marchandes et l’autorisation de bascule n’ont pas été validés.