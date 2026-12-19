import 'dotenv/config';
import { NestFactory } from '@nestjs/core';
import { SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module.js';
import { configureApp, openApiDocument } from './app.setup.js';

async function bootstrap() {
  const app = await NestFactory.create(AppModule, { bodyParser: false });
  app.enableShutdownHooks();
  configureApp(app);
  SwaggerModule.setup('api/docs', app, await openApiDocument(app));
  // HOST defaults to every interface, so the field app can reach the API over the LAN (Expo Go on a phone).
  await app.listen(process.env.PORT ?? 8000, process.env.HOST ?? '0.0.0.0');
}

await bootstrap();
