import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { Model } from 'mongoose';
import { User } from './organization-user.schema';
import type { UpdateProfileDto, UserView } from './organization-account.dto';

@Injectable()
export class OrganizationAccountService {
  constructor(@InjectModel(User.name) private readonly users: Model<User>) {}

  async profile(id: string) {
    return toUserView(await this.users.findById(id).orFail());
  }

  async update(id: string, { name, phone }: UpdateProfileDto) {
    const changes = { ...(name ? { name } : {}), ...(phone ? { phone } : {}) };
    return toUserView(await this.users.findByIdAndUpdate(id, { $set: changes }, { returnDocument: 'after' }).orFail());
  }
}

export const toUserView = ({ _id, email, name, phone, signup }: User): UserView => ({
  id: _id, email, name, phone, industry: signup.industry, state: signup.state, plan: signup.plan, billing: signup.billing,
});
