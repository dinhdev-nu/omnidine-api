import { ConfigService } from '@nestjs/config';
import { AppConfigService } from 'src/config/config.service';
import { EmailTransportKind } from 'src/config/configs/mail.config';
import type { IMailConfig } from 'src/config/configs/mail.config';
import { InboxEmailTransport } from 'src/infrastructure/email/inbox-email.transport';
import { SendgridEmailTransport } from 'src/infrastructure/email/sendgrid-email.transport';
import { UploadEnabledGuard } from 'src/modules/upload/guards/upload-enabled.guard';

const mockInboxSend = jest.fn();
const mockInboxClose = jest.fn();
const mockSendgridSend = jest.fn();
const mockSendgridKey = jest.fn();

jest.mock('nodemailer', () => ({
  createTransport: () => ({ sendMail: mockInboxSend, close: mockInboxClose }),
}));

jest.mock('@sendgrid/mail', () => ({
  MailService: jest.fn().mockImplementation(() => ({
    send: mockSendgridSend,
    setApiKey: mockSendgridKey,
    setTimeout: jest.fn(),
  })),
}));

function configuration(mail: Partial<IMailConfig> = {}): AppConfigService {
  return new AppConfigService(
    new ConfigService({
      mail: {
        transport: EmailTransportKind.INBOX,
        from: 'no-reply@omnidine.test',
        host: '127.0.0.1',
        port: 1025,
        ...mail,
      },
      upload: { enabled: false },
    }),
  );
}

describe('B1 email and upload boundaries', () => {
  const message = {
    to: 'recipient@omnidine.test',
    subject: 'Unit test',
    html: '<p>test</p>',
  };

  beforeEach(() => {
    jest.clearAllMocks();
    mockInboxSend.mockResolvedValue({ accepted: [message.to], rejected: [] });
    mockSendgridSend.mockResolvedValue([]);
  });

  it('delivers inbox messages only through local SMTP and closes the client', async () => {
    const inbox = new InboxEmailTransport(configuration());
    await inbox.send(message);
    expect(mockInboxSend).toHaveBeenCalledWith({
      ...message,
      from: 'no-reply@omnidine.test',
    });
    expect(mockSendgridSend).not.toHaveBeenCalled();
    inbox.onApplicationShutdown();
    expect(mockInboxClose).toHaveBeenCalledTimes(1);
  });

  it('does not report success when inbox rejects a recipient or is unavailable', async () => {
    const inbox = new InboxEmailTransport(configuration());
    mockInboxSend.mockResolvedValueOnce({
      accepted: [],
      rejected: [message.to],
    });
    await expect(inbox.send(message)).rejects.toThrow('did not accept');
    mockInboxSend.mockRejectedValueOnce(new Error('inbox unavailable'));
    await expect(inbox.send(message)).rejects.toThrow('inbox unavailable');
  });

  it('refuses remote SMTP even if configuration validation was bypassed', async () => {
    const inbox = new InboxEmailTransport(
      configuration({ host: 'smtp.example.com' }),
    );
    await expect(inbox.send(message)).rejects.toThrow('local SMTP inbox');
    expect(mockInboxSend).not.toHaveBeenCalled();
  });

  it('does not configure SendGrid when it has no selected credentials', async () => {
    const sendgrid = new SendgridEmailTransport(
      configuration({ transport: EmailTransportKind.SENDGRID }),
    );
    expect(mockSendgridKey).not.toHaveBeenCalled();
    await expect(sendgrid.send(message)).rejects.toThrow('API key and sender');
    expect(mockSendgridSend).not.toHaveBeenCalled();
  });

  it('refuses SendGrid when inbox was selected even if old credentials remain', async () => {
    const sendgrid = new SendgridEmailTransport(
      configuration({
        sendgridSender: 'sender@omnidine.test',
        sendgridApiKey: 'unit-provider-key',
      }),
    );
    await expect(sendgrid.send(message)).rejects.toThrow('not selected');
    expect(mockSendgridSend).not.toHaveBeenCalled();
  });

  it('uses SendGrid only with its configured sender and key', async () => {
    const sendgrid = new SendgridEmailTransport(
      configuration({
        transport: EmailTransportKind.SENDGRID,
        sendgridSender: 'sender@omnidine.test',
        sendgridApiKey: 'unit-provider-key',
      }),
    );
    await sendgrid.send(message);
    expect(mockSendgridKey).toHaveBeenCalledWith('unit-provider-key');
    expect(mockSendgridSend).toHaveBeenCalledWith({
      ...message,
      from: 'sender@omnidine.test',
    });
    expect(mockInboxSend).not.toHaveBeenCalled();
  });

  it('rejects disabled uploads without requiring storage credentials', () => {
    const guard = new UploadEnabledGuard(configuration());
    expect(() => guard.canActivate()).toThrow('Image uploads are disabled');
  });
});
