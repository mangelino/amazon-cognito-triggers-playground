# Cognito Triggers Playground

An interactive web playground for experimenting with AWS Cognito Lambda triggers. Test and develop Cognito trigger functions locally in your browser or deploy them to real AWS infrastructure.

![ui screenshot](images/image.png)

## Features

### 🎮 Sandbox Mode

- **Browser-based execution**: Edit trigger code and test with custom event payloads—all running locally
- **Live code editor**: Monaco editor with syntax highlighting and IntelliSense
- **Instant feedback**: Execute triggers and see results immediately
- **No AWS required**: Perfect for learning and prototyping without cloud costs

### ☁️ Live AWS Mode

- **Full deployment**: Create real Cognito User Pools, Lambda functions, and IAM roles
- **One-click deploy**: Push your trigger code directly to AWS Lambda
- **Real auth flows**: Test actual sign-up, sign-in, and authentication scenarios
- **Live logs**: View CloudWatch logs directly in the UI
- **User management**: Create test users and monitor trigger executions

## Supported Triggers

The playground includes all 10 AWS Cognito Lambda triggers:

1. **Pre Sign-up** - Custom validation and auto-confirmation
2. **Post Confirmation** - Welcome emails and post-registration actions
3. **Pre Authentication** - Custom authentication checks
4. **Post Authentication** - Login tracking and analytics
5. **Custom Message** - Customize verification codes and emails
6. **Define Auth Challenge** - Custom authentication flows
7. **Create Auth Challenge** - Generate custom challenges
8. **Verify Auth Challenge Response** - Validate custom challenge responses
9. **Pre Token Generation** - Modify ID/access tokens
10. **User Migration** - Migrate users from legacy systems

## Tech Stack

- **Frontend**: Vite + React + TypeScript + Tailwind CSS v4
- **Code Editor**: Monaco Editor (VS Code's editor)
- **Backend**: Express.js + AWS SDK v3
- **AWS Services**: Cognito, Lambda, IAM, CloudWatch

## Prerequisites

- Node.js 16+ and npm
- AWS CLI configured with credentials (for Live mode only)
- AWS account with permissions for Cognito, Lambda, IAM (for Live mode only)

## Installation

```bash
# Clone the repository
git clone <repository-url>
cd cognito-triggers-playground

# Install dependencies
npm install --legacy-peer-deps

# Start development servers
npm run dev
```

The app will start two servers:

- **Frontend**: http://localhost:5173
- **Backend API**: http://localhost:3001

## Usage

### Sandbox Mode (Default)

1. Select a trigger from the dropdown
2. Edit the trigger code in the left editor panel
3. Modify the event JSON in the right panel
4. Click **Execute** to run the trigger locally
5. View results and console logs in the output panel

### Live AWS Mode

1. Switch to **Live** mode in the top navigation
2. Enter your AWS credentials and select a region
3. Click **Deploy Resources** to create:
   - Cognito User Pool and App Client
   - IAM Role for Lambda execution
   - Lambda functions for each trigger
4. Push code to specific triggers using **Push to Lambda**
5. Create test users and trigger real authentication flows
6. View execution logs in the **Logs** tab

## Project Structure

```
cognito-triggers-playground/
├── src/
│   ├── components/
│   │   ├── LivePanel.tsx          # Live AWS deployment UI
│   │   ├── SandboxPanel.tsx       # Local execution UI
│   │   └── ...
│   ├── data/
│   │   └── triggers.ts            # Trigger definitions and defaults
│   ├── utils/
│   │   ├── executor.ts            # Browser-side trigger execution
│   │   └── api.ts                 # Backend API client
│   └── App.tsx                    # Main application
├── server/
│   └── index.ts                   # Express API server
└── package.json
```

## API Endpoints

The backend server provides the following endpoints:

- `POST /api/deploy` - Deploy AWS resources
- `POST /api/lambda/update` - Update Lambda function code
- `POST /api/cognito/create-user` - Create Cognito user
- `POST /api/cognito/verify-user` - Verify user email
- `POST /api/cognito/sign-in` - Initiate sign-in flow
- `GET /api/lambda/:functionName/logs` - Get CloudWatch logs
- `GET /api/status` - Get deployment status
- `DELETE /api/cleanup` - Delete all created resources

## AWS Resources Created

All resources are prefixed with `cognito-playground-` for easy identification:

- **IAM Role**: `cognito-playground-lambda-role`
- **Lambda Functions**: `cognito-playground-<TriggerName>` (one per trigger)
- **Cognito User Pool**: `cognito-playground-pool`
- **Cognito User Pool Client**: Auto-generated

## Development

```bash
# Run both frontend and backend in dev mode
npm run dev

# Run frontend only
npm run dev:client

# Run backend only
npm run dev:server

# Build for production
npm run build

# Preview production build
npm run preview
```

## Environment Variables

Create a `.env` file for configuration (optional):

```env
# Backend port (default: 3001)
PORT=3001

# AWS region (can be set in UI)
AWS_REGION=us-east-1
```

## Security Notes

- **Never commit AWS credentials** to version control
- Credentials entered in the UI are stored in browser memory only
- For production use, consider using IAM roles instead of access keys
- The playground creates resources that may incur AWS charges
- Always clean up resources when done testing

## Troubleshooting

### Peer Dependency Warnings

Use `--legacy-peer-deps` flag when installing packages:

```bash
npm install --legacy-peer-deps
```

### AWS Deployment Errors

- Verify AWS credentials have sufficient permissions
- Check that the selected region supports all required services
- Ensure IAM role policies are correctly attached

### Lambda Execution Errors

- Check CloudWatch logs for detailed error messages
- Verify trigger code syntax and return format
- Ensure event structure matches Cognito's expected format

## Cleanup

To remove all AWS resources created by the playground:

1. Click **Cleanup Resources** in Live mode
2. Or manually delete via AWS Console:
   - Cognito User Pool
   - Lambda functions (prefix: `cognito-playground-`)
   - IAM role and policies

## License

MIT

## Contributing

Contributions are welcome! Please open an issue or submit a pull request.

## Resources

- [AWS Cognito Lambda Triggers Documentation](https://docs.aws.amazon.com/cognito/latest/developerguide/cognito-user-identity-pools-working-with-aws-lambda-triggers.html)
- [Cognito User Pool API Reference](https://docs.aws.amazon.com/cognito-user-identity-pools/latest/APIReference/Welcome.html)
- [Lambda Function Handler (Node.js)](https://docs.aws.amazon.com/lambda/latest/dg/nodejs-handler.html)
