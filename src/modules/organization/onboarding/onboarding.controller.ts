import { applyDecorators, Body, Controller, Get, Post, Put } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Endpoint } from '../../../common/http/endpoint';
import { CurrentBusiness, type CurrentBusinessInfo } from '../access/business.guard';
import {
  BranchDto, BusinessDetailsDto, CatalogDto, EmailSenderDto, ModulesDto, OnboardingView, OpeningStockDto, SkipStepDto, StaffInvitesDto,
} from './onboarding.dto';
import { OnboardingService } from './onboarding.service';
import { SETUP_STEPS, type SetupStep } from './setup-progress';

const Save = (path: string, summary: string, description = '') =>
  applyDecorators(
    Put(path),
    Endpoint({
      summary, message: 'Saved.', data: OnboardingView, business: ['owner'], errors: ['VALIDATION_FAILED'],
      description: `${description} Answers with the whole setup.`.trim(),
    }),
  );

@ApiTags('6. Shop: first setup')
@Controller('tenant/onboarding')
export class OnboardingController {
  constructor(private readonly onboarding: OnboardingService) {}

  @Get()
  @Endpoint({ summary: 'The 8 setup steps', message: 'Setup loaded.', data: OnboardingView, business: ['owner'], description: 'Of the business that is open: 1 store, 2 tax, 3 items, 4 stock, 5 preferences, 6 POS register, 7 mobile store, 8 team. Step 2 is saved with PUT /tenant/gst-settings.' })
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

  @Save('modules', 'Step 5: store preferences', 'The modules of the first branch.')
  modules(@CurrentBusiness() business: CurrentBusinessInfo, @Body() body: ModulesDto) {
    return this.onboarding.saveModules(business, body);
  }

  @Save('catalog', 'Step 3: categories and first products', 'Kept as a draft until the catalogue is built.')
  catalog(@CurrentBusiness() business: CurrentBusinessInfo, @Body() body: CatalogDto) {
    return this.onboarding.saveCatalog(business, body);
  }

  @Save('opening-stock', 'Step 4: opening stock', 'Kept as a draft until stock is built.')
  openingStock(@CurrentBusiness() business: CurrentBusinessInfo, @Body() body: OpeningStockDto) {
    return this.onboarding.saveOpeningStock(business, body);
  }

  @Save('email-sender', 'Email sender', 'Not a step of the setup. Has no password yet, so emails still use the platform server.')
  emailSender(@CurrentBusiness() business: CurrentBusinessInfo, @Body() body: EmailSenderDto) {
    return this.onboarding.saveEmailSender(business, body);
  }

  @Save('staff-invites', 'Step 8: staff to invite', 'Keeps the list. Does not send invitations.')
  staffInvites(@CurrentBusiness() business: CurrentBusinessInfo, @Body() body: StaffInvitesDto) {
    return this.onboarding.saveDraft(business, 'team', { staffInvites: body });
  }

  @Post('skip')
  @Endpoint({ summary: 'Skip step 4, 6, 7 or 8', message: 'Skipped.', data: OnboardingView, business: ['owner'], errors: ['VALIDATION_FAILED'] })
  skip(@CurrentBusiness() business: CurrentBusinessInfo, @Body() { step }: SkipStepDto) {
    return this.onboarding.saveDraft(business, SETUP_STEPS[step - 1] as SetupStep, {});
  }
}
