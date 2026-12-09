# Documentación del proyecto (`doc/`)

Índice organizado de la documentación de Empremta.

## Carpetas y documentos principales

| Carpeta / Archivo | Qué contiene |
|---|---|
| [`stellar/`](stellar/README.md) | **Documentación técnica de Stellar:** [Arquitectura Stellar](stellar/ARQUITECTURA-STELLAR.md), [Runbook de despliegue a mainnet](stellar/MAINNET-RUNBOOK.md) (manual, lo corre un socio) y [Auditoría SDF](stellar/STELLAR-AUDIT.md). |
| [`API_CONTRACT.md`](API_CONTRACT.md) | Contrato de endpoints HTTP, payloads y códigos de error entre frontend y backend. |
| `negocio/` | Modelo económico y validación en campo: [Plan de inversión](negocio/PLAN_DE_INVERSION.md), [Validación](negocio/VALIDACION.md) y [Guía de preparación](negocio/VALIDACION-PREP.md). |
| `producto/` | Especificación, narrativa y bitácora: [SPEC](producto/SPEC.md), [Storytelling y fuentes](producto/STORYTELLING.md), [Guion de demo](producto/DEMO.md), [Decisiones](producto/DECISIONES.md) y [Progreso](producto/PROGRESS.md). |
| [`brand/`](brand/LEEME.md) | Paleta de marca, fuentes tipográficas (`Archivo`) y referencia visual de carteles. *(Ruta fija usada por `scripts/generate-qr.js`.)* |
| [`empremta-marca/`](empremta-marca/LEEME.md) | Logos oficiales (PNG/SVG), isotipos, favicons y plantilla de cartel A4. *(Ruta fija usada por `scripts/generate-qr.js`.)* |
| [`prompts-archivo/`](prompts-archivo/README.md) | Briefs y prompts históricos de desarrollo preservados para trazabilidad. |

## Índices de código y operación

- [Guía principal del repositorio](../README.md)
- [Módulos del backend (`server/`)](../server/README.md)
- [Scripts operativos y Stellar CLI (`scripts/`)](../scripts/README.md)
- [Frontend React (`web/`)](../web/README.md)
