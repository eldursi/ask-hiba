// StaticSiteConstruct: a private S3 bucket + CloudFront distribution (Origin Access Control) serving
// pre-built static assets. Used for the published docs site (multi-page HTML).
//
// The bucket is PRIVATE (no public access); only CloudFront (via OAC) can read it - the AWS-recommended
// shape (no legacy public-bucket website hosting). Assets are uploaded by BucketDeployment from a
// pre-built directory (the zensical `site/`), and the CloudFront cache is invalidated
// on deploy.
import { RemovalPolicy, CfnOutput } from 'aws-cdk-lib';
import { Bucket, BlockPublicAccess, BucketEncryption } from 'aws-cdk-lib/aws-s3';
import { Distribution, ViewerProtocolPolicy } from 'aws-cdk-lib/aws-cloudfront';
import { S3BucketOrigin } from 'aws-cdk-lib/aws-cloudfront-origins';
import { BucketDeployment, Source } from 'aws-cdk-lib/aws-s3-deployment';
import { Construct } from 'constructs';

export interface StaticSiteConstructProps {
  // Path to the PRE-BUILT static asset directory (e.g. repo `site/`).
  readonly sourcePath: string;
  readonly removalPolicy: RemovalPolicy;
}

export class StaticSiteConstruct extends Construct {
  constructor(scope: Construct, id: string, props: StaticSiteConstructProps) {
    super(scope, id);

    const bucket = new Bucket(this, 'Bucket', {
      blockPublicAccess: BlockPublicAccess.BLOCK_ALL, // private; CloudFront OAC reads it
      encryption: BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      removalPolicy: props.removalPolicy,
      autoDeleteObjects: props.removalPolicy === RemovalPolicy.DESTROY,
    });

    const distribution = new Distribution(this, 'Distribution', {
      defaultRootObject: 'index.html',
      defaultBehavior: {
        origin: S3BucketOrigin.withOriginAccessControl(bucket), // OAC - no public bucket, no OAI
        viewerProtocolPolicy: ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
      },
      comment: `rag static site (${id})`,
    });

    new BucketDeployment(this, 'Deploy', {
      sources: [Source.asset(props.sourcePath)],
      destinationBucket: bucket,
      distribution, // invalidate the CloudFront cache on each deploy
      distributionPaths: ['/*'],
      prune: true,
    });

    new CfnOutput(this, 'Url', { value: `https://${distribution.distributionDomainName}/` });
  }
}
