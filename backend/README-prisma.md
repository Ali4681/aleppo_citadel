# PostgreSQL and Prisma

The backend uses Prisma ORM 7 with PostgreSQL. Set `DATABASE_URL` in `.env`; `.env.example` contains the local development value.

For local PostgreSQL with Docker Compose:

```powershell
docker compose up -d postgres
npm run db:migrate -- --name init
npm run start:dev
```

The Prisma schema is `prisma/schema.prisma`; generated client code goes to `src/generated/prisma`. Add models there, then run `npm run db:migrate -- --name <migration-name>`. For an already migrated production database, use `npm run db:deploy`.
