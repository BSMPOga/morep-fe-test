import { Module } from "@nestjs/common";
import { TypeOrmModule } from "@nestjs/typeorm";
import { NamingSeries } from "./entities/naming-series.entity";
import { NamingSeriesService } from "./naming-series.service";

@Module({
	imports: [TypeOrmModule.forFeature([NamingSeries])],
	providers: [NamingSeriesService],
	exports: [NamingSeriesService],
})
export class NamingSeriesModule {}
