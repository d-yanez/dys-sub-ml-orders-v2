# Changelog

## [2026-12-10]
- Nuevo publisher Pub/Sub `reservation.refresh.requested` (contrato C4, spec S25) en `src/infrastructure/reservationRefreshPublisher.js` con `@google-cloud/pubsub`.
- `ProcessMlOrderEventUseCase` publica un refresh por `orderId` después del upsert de la orden y del enriquecimiento post-upsert; nunca si el upsert falló y nunca en el early return de evento ya registrado.
- Fallas o timeouts del publish (≤ 3 s) se loguean como `reservation_refresh_publish_failed` y se descartan: ACK y resultado sin cambios.
- Nuevas variables: `RESERVATION_REFRESH_TOPIC` (vacío = no-op) y `RESERVATION_REFRESH_PUBLISH_TIMEOUT_MS` (default 3000).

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
