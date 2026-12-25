import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { MongooseModule } from '@nestjs/mongoose';
import { OrganizationAccessModule } from '../access/organization-access.module';
import { OrganizationAccountModule } from '../account/organization-account.module';
import { OrganizationLoginController } from './organization-login.controller';
import { OrganizationSignupController } from './organization-signup.controller';
import { LoginEvent, LoginEventSchema, Session, SessionSchema, VerificationToken, VerificationTokenSchema } from './organization-auth.schemas';
import { OrganizationLoginService } from './organization-login.service';
import { OrganizationSessionService } from './organization-session.service';
import { OrganizationSignupService } from './organization-signup.service';

@Module({
  imports: [
    OrganizationAccessModule,
    OrganizationAccountModule,
    JwtModule.register({}),
    MongooseModule.forFeature([
      { name: Session.name, schema: SessionSchema },
      { name: VerificationToken.name, schema: VerificationTokenSchema },
      { name: LoginEvent.name, schema: LoginEventSchema },
    ]),
  ],
  controllers: [OrganizationSignupController, OrganizationLoginController],
  providers: [OrganizationLoginService, OrganizationSignupService, OrganizationSessionService],
  // For OrganizationAuthGuard, which app.module.ts applies to every endpoint.
  exports: [OrganizationSessionService, OrganizationLoginService],
})
export class OrganizationAuthModule {}
