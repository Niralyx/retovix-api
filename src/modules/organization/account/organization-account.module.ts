import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { User, UserSchema } from './organization-user.schema';
import { OrganizationAccountController } from './organization-account.controller';
import { OrganizationAccountService } from './organization-account.service';

@Module({
  imports: [MongooseModule.forFeature([{ name: User.name, schema: UserSchema }])],
  controllers: [OrganizationAccountController],
  providers: [OrganizationAccountService],
  exports: [MongooseModule],
})
export class OrganizationAccountModule {}
