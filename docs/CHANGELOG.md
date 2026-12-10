# Changelog

## [2026-12-10]
- Nuevo publisher Pub/Sub `reservation.refresh.requested` (contrato C4, spec S25) en `src/infrastructure/reservationRefreshPublisher.js` con `@google-cloud/pubsub`.
- `ProcessMlOrderEventUseCase` publica un refresh por `orderId` después del upsert de la orden y del enriquecimiento post-upsert; nunca si el upsert falló y nunca en el early return de evento ya registrado.
- Fallas o timeouts del publish (≤ 3 s) se loguean como `reservation_refresh_publish_failed` y se descartan: ACK y resultado sin cambios.
- Nuevas variables: `RESERVATION_REFRESH_TOPIC` (vacío = no-op) y `RESERVATION_REFRESH_PUBLISH_TIMEOUT_MS` (default 3000).
- Baseline de seguridad de dependencias (`pnpm audit --audit-level high` en 0, sin bajar umbrales ni ignorar avisos): `mongodb` `^6.12.0` → `^7.9.1` (resuelve 7.10.0; crítico GHSA-qmhq-mh7j-xr7c y alto GHSA-77w5-j825-v4qm), `express` `^4.18.2` → `^4.22.3` y `body-parser` `^1.20.2` → `^1.20.9` (proxy-addr 2.0.8, qs 6.16), overrides `brace-expansion` 5.0.13 y `proxy-addr` 2.0.8. `engines.node` pasa a `>=20.19.0`, el mínimo que exige el driver 7; sin cambios de comportamiento en el código de la aplicación. Ambos lockfiles (`pnpm-lock.yaml` y `package-lock.json`, este último usado por `npm ci` en el Dockerfile) quedan sincronizados.

## [2026-03-17]
- Added persistence of `user_product_id` in `order` during `ml_item` enrichment phase.
- Persistence rule: set `user_product_id` only when ML item returns a non-empty string (trimmed); do not overwrite with null/undefined/empty.
- Added technical docs baseline in `docs/`:
  - `ARCHITECTURE.md`
  - `ENGINEERING_PRACTICES.md`
  - `README.md`
  - `RELEASE_PROCESS.md`
  - `SDD.md`
  - `CHANGELOG.md`
- Added persistent AI context docs in `docs/ai/` (system map, current state, working rules, skills).
- Smoke validated with order `2000015581952128`: `user_product_id` persisted in `order`.
