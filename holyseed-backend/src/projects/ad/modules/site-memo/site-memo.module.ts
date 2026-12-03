import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { FilesModule } from '@shared/files/files.module';
import { SiteMemoMaterial, SiteMemoPreset, SiteMemoSite, SiteMemoUsage, SiteMemoZone } from './entities';
import { SiteMemoController } from './site-memo.controller';
import { SiteMemoService } from './site-memo.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([SiteMemoSite, SiteMemoZone, SiteMemoMaterial, SiteMemoPreset, SiteMemoUsage]),
    FilesModule,
  ],
  controllers: [SiteMemoController],
  providers: [SiteMemoService],
})
export class SiteMemoModule {}
