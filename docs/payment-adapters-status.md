# État des adaptateurs de paiement

| Fournisseur | État du code | Activation requise |
|---|---|---|
| Wave | Checkout natif, vérification d’état, signature webhook horodatée et déduplication par ID d’événement | Clé API de test et Signing Secret du compte marchand pour validation sandbox |
| Orange Money | Désactivé en mode fermé ; aucun endpoint générique n’est utilisé comme substitut natif | Accès marchand, identifiants Orange Money Web Payment et documentation callback propre au compte |
| MTN MoMo | Désactivé en mode fermé ; aucun callback n’est accepté comme paiement confirmé sans vérification native | API User, API Key, clé de souscription Collections, environnement cible et validation du statut côté API |

## Règles de livraison

- Les tests simulés ne valent pas validation sandbox.
- Un fournisseur non activé ne doit jamais retomber silencieusement sur `UNIVERSAL_API`.
- Le webhook doit vérifier le montant, la devise, la référence interne, le tenant et l’identifiant d’événement.
- Les paiements réels restent désactivés tant que les identifiants LIVE et la validation marchande ne sont pas explicitement autorisés.