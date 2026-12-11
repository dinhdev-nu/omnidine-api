import { Module } from '@nestjs/common';
import { UploadService } from './upload.service';
import { UploadController } from './upload.controller';
import { MulterModule } from '@nestjs/platform-express';
import { AppConfigService } from 'src/config/config.service';
import { multerConfig } from './config/multer.config';
import { CloudinaryProvider } from './providers/cloudinary.provider';
import { UploadEnabledGuard } from './guards/upload-enabled.guard';

@Module({
  imports: [
    MulterModule.registerAsync({
      inject: [AppConfigService],
      useFactory: (config: AppConfigService) => multerConfig(config),
    }),
  ],
  controllers: [UploadController],
  providers: [UploadService, UploadEnabledGuard, CloudinaryProvider],
})
export class UploadModule {}
