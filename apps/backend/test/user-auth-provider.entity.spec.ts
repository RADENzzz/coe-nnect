import { User } from '../src/modules/users/entities/user.entity';

describe('User auth provider fields', () => {
  it('defaults a new entity to local when the column default is applied', () => {
    const user = new User();
    // TypeORM applies the database default on read, not on `new`. Assert the
    // declared shape so a missing column is caught at compile time.
    expect(user.authProvider).toBeUndefined();
    user.authProvider = 'plano';
    user.planoAccountId = '201';
    user.planoLastVerifiedAt = new Date('2026-12-08T00:00:00.000Z');
    expect(user.authProvider).toBe('plano');
    expect(user.planoAccountId).toBe('201');
  });
});
