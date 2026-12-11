import { Injectable } from '@nestjs/common';
import type { PipeTransform } from '@nestjs/common';
import { Types } from 'mongoose';
import { ERROR_CODES } from '../constants/error-codes';
import { ApiException } from '../exceptions/api.exception';

@Injectable()
export class ObjectIdPipe implements PipeTransform<unknown, Types.ObjectId> {
  transform(value: unknown): Types.ObjectId {
    if (typeof value !== 'string' || !/^[a-fA-F0-9]{24}$/.test(value)) {
      throw new ApiException(400, ERROR_CODES.INVALID_ID, 'Invalid resource identifier.', {
        reason: 'INVALID_PAYLOAD',
      });
    }
    return new Types.ObjectId(value);
  }
}
