import { Module } from "@nestjs/common";
import { TypeOrmModule } from "@nestjs/typeorm";
import { PlatformModule } from "../platform/platform.module";
import { CloudinaryService } from "./cloudinary.service";
import { CompanyFile } from "./entities/company-file.entity";
import { FilesController } from "./files.controller";
import { FilesService } from "./files.service";

@Module({
	imports: [TypeOrmModule.forFeature([CompanyFile]), PlatformModule],
	controllers: [FilesController],
	providers: [CloudinaryService, FilesService],
})
export class FilesModule {}
