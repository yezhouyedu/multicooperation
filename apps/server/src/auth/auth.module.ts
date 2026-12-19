import { Module } from '@nestjs/common';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { QueueExpiry } from './admission';
import { ExperimentConditionAssignmentModule } from '../experiment/experiment-condition-assignment.module';

@Module({
  imports: [ExperimentConditionAssignmentModule],
  controllers: [AuthController],
  providers: [AuthService, QueueExpiry],
})
export class AuthModule {}
