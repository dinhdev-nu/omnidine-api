import { Controller, Get, Param, UseGuards } from '@nestjs/common';
import { Public } from 'src/infrastructure/http/decorators/public.decorator';
import { NoQueryGuard } from 'src/infrastructure/http/guards/no-query.guard';
import { TableQrParamsDto } from './dto/table-qr-params.dto';
import type { PublicTableContextResponse } from './table-response.mapper';
import { TablesService } from './tables.service';

@Public()
@Controller('public/tables')
export class PublicTablesController {
  constructor(private readonly tables: TablesService) {}

  @Get(':qrCode')
  @UseGuards(NoQueryGuard)
  scan(@Param() params: TableQrParamsDto): Promise<PublicTableContextResponse> {
    return this.tables.scan(params.qrCode);
  }
}
