import { applyDecorators, Body, Controller, Get, Post, Put } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Endpoint } from '../../../common/http/endpoint';
import { CurrentBusiness, type CurrentBusinessInfo } from '../access/business.guard';
import {
  BranchDto, BusinessDetailsDto, CatalogDto, EmailSenderDto, ModulesDto, OnboardingView, SkipStepDto,
} from './onboarding.dto';
import { OnboardingService } from './onboarding.service';
import { SETUP_STEPS, type SetupStep } from './setup-progress';

const Save = (path: string, summary: string, description = '') =>
  applyDecorators(
    Put(path),
    Endpoint({
      summary, message: 'Saved.', data: OnboardingView, business: ['business.manage'], errors: ['VALIDATION_FAILED'],
      description: `${description} Answers with the whole setup.`.trim(),
    }),
  );

@ApiTags('6. Shop: first setup')
@Controller('tenant/onboarding')
export class OnboardingController {
  constructor(private readonly onboarding: OnboardingService) {}

  @Get()
  @Endpoint({ summary: 'The 7 setup steps', message: 'Setup loaded.', data: OnboardingView, business: ['business.manage'], description: 'Of the business that is open: 1 store, 2 tax, 3 items, 4 stock, 5 preferences, 6 POS register, 7 team. Step 2 is saved with PUT /tenant/gst-settings, step 5 with PUT /tenant/billing-settings, step 7 with POST /tenant/staff/invitations.' })
  view(@CurrentBusiness() business: CurrentBusinessInfo) {
    return this.onboarding.view(business);
  }

  @Save('business-details', 'Step 1: name, contact, tax number and address', 'The country cannot change.')
  businessDetails(@CurrentBusiness() business: CurrentBusinessInfo, @Body() body: BusinessDetailsDto) {
    return this.onboarding.saveBusinessDetails(business, body);
  }

  @Save('branch', 'First branch and working hours', 'Not a step of the setup.')
  branch(@CurrentBusiness() business: CurrentBusinessInfo, @Body() body: BranchDto) {
    return this.onboarding.saveBranch(business, body);
  }

  @Save('modules', 'Extra modules of the first branch', 'Not a step of the setup, and no page shows them yet: the modules come with later versions.')
  modules(@CurrentBusiness() business: CurrentBusinessInfo, @Body() body: ModulesDto) {
    return this.onboarding.saveModules(business, body);
  }

  @Save('catalog', 'Step 3: categories and first products', 'Kept as a draft until the catalogue is built.')
  catalog(@CurrentBusiness() business: CurrentBusinessInfo, @Body() body: CatalogDto) {
    return this.onboarding.saveCatalog(business, body);
  }

  @Save('email-sender', 'Email sender', 'Not a step of the setup. Has no password yet, so emails still use the platform server.')
  emailSender(@CurrentBusiness() business: CurrentBusinessInfo, @Body() body: EmailSenderDto) {
    return this.onboarding.saveEmailSender(business, body);
  }

  @Post('skip')
  @Endpoint({ summary: 'Skip step 4, 6 or 7', message: 'Skipped.', data: OnboardingView, business: ['business.manage'], errors: ['VALIDATION_FAILED'] })
  skip(@CurrentBusiness() business: CurrentBusinessInfo, @Body() { step }: SkipStepDto) {
    return this.onboarding.saveDraft(business, SETUP_STEPS[step - 1] as SetupStep, {});
  }
}
