import { Module } from '@nestjs/common';
import { PlanoAuthClientService } from './plano-auth-client.service';

@Module({
  providers: [PlanoAuthClientService],
  exports: [PlanoAuthClientService],
})
export class PlanoAuthModule {}
