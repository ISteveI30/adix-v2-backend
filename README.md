# ADIX v2 - Backend

API REST del sistema administrativo ADIX, orientado a la gestión
académica y administrativa de una academia preuniversitaria.

## Tecnologías

- Node.js 24.23.0
- pnpm 10.34.9
- NestJS 11
- TypeScript 5.9.3
- PostgreSQL 17.12
- Prisma ORM 7.10.1
- Clerk Authentication
- Docker y Docker Compose
- Jest
- ESLint y Prettier

## Arquitectura

El proyecto utiliza una arquitectura de monolito modular por capas,
priorizando la separación de responsabilidades, la mantenibilidad
y la simplicidad del código.

## Estructura del proyecto

```text
src/
├── common/       # Componentes compartidos
├── config/       # Configuración del sistema
├── database/     # Integración con la base de datos
├── generated/    # Código generado automáticamente
├── modules/      # Módulos de negocio
├── app.module.ts
└── main.ts

prisma/
└── schema.prisma

test/
```

## Requisitos

- Git
- Docker Desktop
- Docker Compose
- Cuenta y aplicación configurada en Clerk

## Instalación

Clonar el repositorio:

```bash
git clone https://github.com/ISteveI30/adix-v2-backend.git
cd adix-v2-backend
```

Crear el archivo de variables de entorno a partir de `.env.example`.

En PowerShell:

```powershell
Copy-Item .env.example .env
```

Configurar las credenciales de Clerk y PostgreSQL en el archivo `.env`.

## Ejecutar el proyecto

```bash
docker compose up -d --build
```

## Servicios

| Servicio | Dirección |
|----------|-----------|
| API REST | http://localhost:4001/api/v1 |
| PostgreSQL | localhost:5433 |

## Comandos de desarrollo

```bash
docker compose up -d
docker compose stop
docker compose restart
docker compose logs -f backend
```

## Dependencias

```bash
docker compose exec backend pnpm install
```

## Calidad de código

```bash
docker compose exec backend pnpm format
docker compose exec backend pnpm lint
docker compose exec backend pnpm build
docker compose exec backend pnpm test
```

## Prisma ORM

Validar el esquema:

```bash
docker compose exec backend pnpm exec prisma validate
```

## Autenticación

La autenticación se realiza mediante Clerk.

Los endpoints están protegidos mediante un guard global, salvo
aquellos definidos explícitamente como públicos.

Las solicitudes autenticadas deben incluir:

```http
Authorization: Bearer <token>
```

## Convenciones

- Código fuente en inglés.
- Interfaz de usuario en español.
- Archivos en kebab-case.
- Variables y funciones en camelCase.
- Clases en PascalCase.
- Indentación de 2 espacios.
- Saltos de línea LF.
- Versionamiento de API mediante /api/v1.

## Seguridad

Las credenciales y variables de entorno no deben almacenarse
en el repositorio.

El archivo `.env.example` sirve como plantilla de configuración.

## Estado del proyecto

En desarrollo.
