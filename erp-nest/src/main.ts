import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "./app.module";
import { env } from "./config/env";

async function bootstrap() {
	const app = await NestFactory.create(AppModule);
	app.enableCors({
		origin: env.CORS_ORIGINS.split(",").map((origin) => origin.trim()),
		methods: ["GET", "POST", "PUT", "PATCH", "DELETE"],
		allowedHeaders: ["Content-Type", "Authorization"],
	});
	await app.listen(env.PORT);
}

void bootstrap();
