import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { User } from './entities/user.entity';
import { UserPresence } from './entities/user-presence.entity';
import { Department } from '../departments/entities/department.entity';
import { Faculty } from '../faculty/entities/faculty.entity';
import { UsersService } from './users.service';
import { UsersController } from './users.controller';
import { NotificationsModule } from '../notifications/notifications.module';
import { PlanoAuthModule } from '../plano-auth/plano-auth.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([User, UserPresence, Department, Faculty]),
    NotificationsModule,
    PlanoAuthModule,
  ],
  controllers: [UsersController],
  providers: [UsersService],
  exports: [UsersService],
})
export class UsersModule {}