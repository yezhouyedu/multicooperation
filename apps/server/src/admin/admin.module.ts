import { Module } from '@nestjs/common';
import { AdminAuthController } from './admin-auth.controller';
import { AdminAuthGuard } from './admin-auth.guard';
import { AdminAuthService } from './admin-auth.service';
import { AdminController } from './admin.controller';
import { FinanceController } from './finance.controller';
import { AdminService } from './admin.service';
import { SideTaskAdminController } from './sidetask-admin.controller';
import { SideTaskAdminService } from './sidetask-admin.service';
import { ExperimentConditionAssignmentModule } from '../experiment/experiment-condition-assignment.module';

@Module({
  imports: [ExperimentConditionAssignmentModule],
  controllers: [AdminAuthController, AdminController, SideTaskAdminController, FinanceController],
  providers: [AdminAuthService, AdminAuthGuard, AdminService, SideTaskAdminService],
  exports: [AdminAuthService, AdminAuthGuard],
})
export class AdminModule {}
