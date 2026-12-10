import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { CapController } from './cap.controller';
import { CapService } from './cap.service';
import { User } from '../users/entities/user.entity';
import { Department } from '../departments/entities/department.entity';
import { SystemStatusModule } from '../system-status/system-status.module';
import { PlanoAuthModule } from '../plano-auth/plano-auth.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([User, Department]),
    SystemStatusModule,
    PlanoAuthModule,
  ],
  controllers: [AuthController, CapController],
  providers: [AuthService, CapService],
  exports: [AuthService],
})
export class AuthModule {}
