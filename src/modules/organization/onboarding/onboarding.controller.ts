import { applyDecorators, Body, Controller, Get, Post, Put } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Endpoint } from '../../../common/http/endpoint';
import { CurrentBusiness, type CurrentBusinessInfo } from '../access/business.guard';
import {
  BranchDto, BusinessDetailsDto, CatalogDto, CurrencyTaxDto, EmailSenderDto, ModulesDto, OnboardingView, OpeningStockDto, SkipStepDto, StaffInvitesDto,
} from './onboarding.dto';
import { OnboardingService } from './onboarding.service';

const Step = (number: number, path: string, summary: string, description = '') =>
  applyDecorators(
    Put(path),
    Endpoint({
      summary: `Step ${number}: ${summary}`, message: 'Saved.', data: OnboardingView, business: ['owner'], errors: ['VALIDATION_FAILED'],
      description: `${description} Answers with the whole setup.`.trim(),
    }),
  );

@ApiTags('6. Shop: first setup')
@Controller('tenant/onboarding')
export class OnboardingController {
  constructor(private readonly onboarding: OnboardingService) {}

  @Get()
  @Endpoint({ summary: 'The 8 setup steps', message: 'Setup loaded.', data: OnboardingView, business: ['owner'], description: 'Of the business that is open.' })
  view(@CurrentBusiness() business: CurrentBusinessInfo) {
    return this.onboarding.view(business);
  }

  @Step(1, 'business-details', 'name, contact, tax number and address', 'The country cannot change.')
  businessDetails(@CurrentBusiness() business: CurrentBusinessInfo, @Body() body: BusinessDetailsDto) {
    return this.onboarding.saveBusinessDetails(business, body);
  }

  @Step(2, 'currency-tax', 'currency, timezone and default tax')
  currencyTax(@CurrentBusiness() business: CurrentBusinessInfo, @Body() body: CurrencyTaxDto) {
    return this.onboarding.saveCurrencyTax(business, body);
  }

  @Step(3, 'branch', 'first branch and working hours')
  branch(@CurrentBusiness() business: CurrentBusinessInfo, @Body() body: BranchDto) {
    return this.onboarding.saveBranch(business, body);
  }

  @Step(4, 'modules', 'modules of the first branch')
  modules(@CurrentBusiness() business: CurrentBusinessInfo, @Body() body: ModulesDto) {
    return this.onboarding.saveModules(business, body);
  }

  @Step(5, 'catalog', 'categories and first products', 'Kept as a draft until the catalogue is built.')
  catalog(@CurrentBusiness() business: CurrentBusinessInfo, @Body() body: CatalogDto) {
    return this.onboarding.saveCatalog(business, body);
  }

  @Step(6, 'opening-stock', 'opening stock', 'Kept as a draft until stock is built.')
  openingStock(@CurrentBusiness() business: CurrentBusinessInfo, @Body() body: OpeningStockDto) {
    return this.onboarding.saveOpeningStock(business, body);
  }

  @Step(7, 'email-sender', 'email sender', 'Has no password yet, so emails still use the platform server.')
  emailSender(@CurrentBusiness() business: CurrentBusinessInfo, @Body() body: EmailSenderDto) {
    return this.onboarding.saveDraft(business, 7, { emailSender: body });
  }

  @Step(8, 'staff-invites', 'staff to invite', 'Keeps the list. Does not send invitations.')
  staffInvites(@CurrentBusiness() business: CurrentBusinessInfo, @Body() body: StaffInvitesDto) {
    return this.onboarding.saveDraft(business, 8, { staffInvites: body });
  }

  @Post('skip')
  @Endpoint({ summary: 'Skip step 6, 7 or 8', message: 'Skipped.', data: OnboardingView, business: ['owner'], errors: ['VALIDATION_FAILED'] })
  skip(@CurrentBusiness() business: CurrentBusinessInfo, @Body() { step }: SkipStepDto) {
    return this.onboarding.saveDraft(business, step, {});
  }
}
