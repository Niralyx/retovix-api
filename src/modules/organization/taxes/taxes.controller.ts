import { Body, Controller, Delete, Get, Param, Patch, Post, Put } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Endpoint } from '../../../common/http/endpoint';
import { CurrentBusiness, type CurrentBusinessInfo } from '../access/business.guard';
import type { Permission } from '../access/permissions';
import { DefaultTaxDto, GstSettingsDto, GstSettingsView, TaxRateDto, TaxRatesView, UpdateTaxRateDto } from './taxes.dto';
import { TaxesService } from './taxes.service';

const manage: Permission[] = ['business.manage'];
/** Items need them too. */
const see: Permission[] = ['business.manage', 'item.view'];

@ApiTags('7. Shop: taxes')
@Controller('tenant')
export class TaxesController {
  constructor(private readonly taxes: TaxesService) {}

  @Get('gst-settings')
  @Endpoint({ summary: 'GST registration', message: 'GST settings loaded.', data: GstSettingsView, business: ['business.manage', 'item.manage'] })
  gst(@CurrentBusiness() current: CurrentBusinessInfo) {
    return this.taxes.gst(current);
  }

  @Put('gst-settings')
  @Endpoint({
    summary: 'Save the GST registration', message: 'GST settings saved.', data: GstSettingsView, business: manage, errors: ['VALIDATION_FAILED'],
    description: 'Also finishes step 2 of the shop setup. Without a registration the GSTIN is removed and the default tax is switched off.',
  })
  saveGst(@CurrentBusiness() current: CurrentBusinessInfo, @Body() body: GstSettingsDto) {
    return this.taxes.saveGst(current, body);
  }

  @Get('tax-rates')
  @Endpoint({ summary: 'Tax rates', message: 'Tax rates loaded.', data: TaxRatesView, business: see })
  list(@CurrentBusiness() current: CurrentBusinessInfo) {
    return this.taxes.list(current);
  }

  @Post('tax-rates')
  @Endpoint({ summary: 'Add a tax rate', status: 201, message: 'Tax added.', data: TaxRatesView, business: manage, errors: ['VALIDATION_FAILED'], description: 'Answers with the whole list.' })
  create(@CurrentBusiness() current: CurrentBusinessInfo, @Body() body: TaxRateDto) {
    return this.taxes.create(current, body);
  }

  @Put('tax-rates/default')
  @Endpoint({ summary: 'Choose the default tax', message: 'Default tax saved.', data: TaxRatesView, business: manage, errors: ['VALIDATION_FAILED'], description: 'New products start with it.' })
  saveDefault(@CurrentBusiness() current: CurrentBusinessInfo, @Body() body: DefaultTaxDto) {
    return this.taxes.saveDefault(current, body);
  }

  @Patch('tax-rates/:id')
  @Endpoint({
    summary: 'Change a tax rate', message: 'Tax saved.', data: TaxRatesView, business: manage, errors: ['VALIDATION_FAILED', 'DEFAULT_TAX_IN_USE'],
    description: 'Send only the fields to change. The default tax cannot become inactive.',
  })
  update(@CurrentBusiness() current: CurrentBusinessInfo, @Param('id') id: string, @Body() body: UpdateTaxRateDto) {
    return this.taxes.update(current, id, body);
  }

  @Delete('tax-rates/:id')
  @Endpoint({ summary: 'Delete a tax rate', message: 'Tax deleted.', data: TaxRatesView, business: manage, errors: ['DEFAULT_TAX_IN_USE'] })
  remove(@CurrentBusiness() current: CurrentBusinessInfo, @Param('id') id: string) {
    return this.taxes.remove(current, id);
  }
}
