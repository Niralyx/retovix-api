import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, ArrayUnique, IsArray, IsBoolean, IsEmail, IsIn, IsNotEmpty, IsOptional, IsString, IsUUID, MaxLength, ValidateIf, ValidateNested } from 'class-validator';
import { LowerCase, Trim } from '../../common/http/validation';
import { UserView } from '../organization/account/organization-account.dto';
import { PERMISSIONS, ROLE_CODES, type RoleCode } from '../organization/access/permissions';

/** There is one owner: who created the business. */
const GIVEN = ROLE_CODES.filter((code) => code !== 'owner');
const STORES = { type: [String] as [typeof String], format: 'uuid', nullable: true, description: 'Null: all stores' };

export class StaffAccessDto {
  @ApiProperty({ enum: GIVEN }) @IsIn(GIVEN, { message: 'Select a role' }) role: RoleCode;
  @ApiProperty(STORES) @ValidateIf((dto: StaffAccessDto) => dto.branchIds !== null)
  @IsArray({ message: 'Select a store' }) @ArrayMinSize(1, { message: 'Select a store' }) @ArrayMaxSize(200) @ArrayUnique() @IsUUID(undefined, { each: true, message: 'Select a store' })
  branchIds: string[] | null;
}
export class StaffInviteDto extends StaffAccessDto {
  @ApiProperty({ example: 'ravi@sivamart.in' }) @LowerCase() @MaxLength(254) @IsEmail({}, { message: 'Enter a valid email address' }) email: string;
}
export class StaffInvitesDto {
  @ApiProperty({ type: [StaffInviteDto] }) @IsArray() @ArrayMinSize(1) @ArrayMaxSize(20) @ValidateNested({ each: true }) @Type(() => StaffInviteDto) invites: StaffInviteDto[];
}

export class InvitationTokenDto {
  @ApiProperty({ description: 'From the emailed link' }) @IsString() @MaxLength(100) @IsNotEmpty() token: string;
}
export class AcceptInvitationDto extends InvitationTokenDto {
  @ApiProperty({ example: 'Mango-river-42', description: 'A new one, or the one of the account that exists already' }) @IsString() @MaxLength(128) @IsNotEmpty({ message: 'Enter a password' }) password: string;
  @ApiPropertyOptional({ example: 'Ravi Kumar', description: 'For a new account' }) @Trim() @IsOptional() @IsString() @MaxLength(100) name?: string;
  @ApiPropertyOptional({ description: 'For a new account: true' }) @IsOptional() @IsBoolean() terms?: boolean;
}

class StoreView {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty() name: string;
}
class StaffAccessView {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty() email: string;
  @ApiProperty({ enum: ROLE_CODES }) role: string;
  @ApiProperty({ example: 'Cashier' }) roleName: string;
  @ApiProperty(STORES) branchIds: string[] | null;
  @ApiProperty({ description: 'You may change or remove this one' }) changeable: boolean;
}
class StaffMemberView extends StaffAccessView {
  @ApiProperty() name: string;
  @ApiProperty({ description: 'You' }) self: boolean;
}
class StaffInvitationView extends StaffAccessView {
  @ApiProperty() invitedBy: string;
  @ApiProperty() expiresAt: string;
  @ApiProperty() expired: boolean;
}
class RoleChoiceView {
  @ApiProperty({ enum: ROLE_CODES }) code: string;
  @ApiProperty() name: string;
  @ApiProperty() description: string;
}
class PlacesView {
  @ApiProperty({ example: 3, description: 'People and open invitations' }) used: number;
  @ApiProperty({ type: Number, nullable: true, example: 25, description: 'Null: no limit' }) most: number | null;
  @ApiProperty({ example: 'Professional' }) planName: string;
}
export class StaffView {
  @ApiProperty({ type: [StaffMemberView] }) members: StaffMemberView[];
  @ApiProperty({ type: [StaffInvitationView] }) invitations: StaffInvitationView[];
  @ApiProperty({ type: [RoleChoiceView], description: 'The ones you may give' }) roles: RoleChoiceView[];
  @ApiProperty({ type: [StoreView], description: 'The ones you may give' }) branches: StoreView[];
  @ApiProperty({ description: 'You may give access to all stores' }) allBranches: boolean;
  @ApiProperty({ type: PlacesView, description: 'How many people the plan allows' }) places: PlacesView;
}

class PermissionView {
  @ApiProperty({ enum: Object.keys(PERMISSIONS) }) code: string;
  @ApiProperty() name: string;
}
class RoleView extends RoleChoiceView {
  @ApiProperty({ description: 'The plan of the business has this role' }) included: boolean;
  @ApiProperty({ enum: Object.keys(PERMISSIONS), isArray: true }) permissions: string[];
}
export class RolesView {
  @ApiProperty({ type: [PermissionView] }) permissions: PermissionView[];
  @ApiProperty({ type: [RoleView] }) roles: RoleView[];
}

export class InvitationView {
  @ApiProperty({ example: 'Siva Mart' }) businessName: string;
  @ApiProperty() email: string;
  @ApiProperty({ example: 'Cashier' }) roleName: string;
  @ApiProperty() invitedBy: string;
  @ApiProperty({ description: 'This address has an account: its password is enough' }) hasAccount: boolean;
}
export class AcceptedInvitationView {
  @ApiProperty() accessToken: string;
  @ApiProperty({ type: UserView }) user: UserView;
  @ApiProperty({ format: 'uuid', description: 'Open it with select-tenant' }) tenantId: string;
}
