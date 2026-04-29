import * as cdk from "aws-cdk-lib";
import * as ec2 from "aws-cdk-lib/aws-ec2";
import * as ecs from "aws-cdk-lib/aws-ecs";
import * as elbv2 from "aws-cdk-lib/aws-elasticloadbalancingv2";
import * as rds from "aws-cdk-lib/aws-rds";
import * as logs from "aws-cdk-lib/aws-logs";
import * as secretsmanager from "aws-cdk-lib/aws-secretsmanager";
import * as acm from "aws-cdk-lib/aws-certificatemanager";
import * as route53 from "aws-cdk-lib/aws-route53";
import * as targets from "aws-cdk-lib/aws-route53-targets";
import { Construct } from "constructs";
import type { DnsConfig } from "./dns";

type KeycloakStackProps = cdk.StackProps & {
  vpc: ec2.Vpc;
  dns?: DnsConfig;
};

export class KeycloakStack extends cdk.Stack {
  public readonly issuer: string;
  public readonly publicUrl: string;

  constructor(scope: Construct, id: string, props: KeycloakStackProps) {
    super(scope, id, props);

    const { vpc, dns } = props;

    const dbSecret = new secretsmanager.Secret(this, "DbSecret", {
      secretName: "kcspa/keycloak/db",
      generateSecretString: {
        secretStringTemplate: JSON.stringify({ username: "keycloak" }),
        generateStringKey: "password",
        excludePunctuation: true,
        passwordLength: 24,
      },
    });

    const db = new rds.DatabaseInstance(this, "Db", {
      engine: rds.DatabaseInstanceEngine.postgres({
        version: rds.PostgresEngineVersion.VER_16_4,
      }),
      vpc,
      vpcSubnets: { subnetType: ec2.SubnetType.PRIVATE_ISOLATED },
      instanceType: ec2.InstanceType.of(ec2.InstanceClass.T4G, ec2.InstanceSize.MICRO),
      allocatedStorage: 20,
      maxAllocatedStorage: 50,
      multiAz: false,
      databaseName: "keycloak",
      credentials: rds.Credentials.fromSecret(dbSecret),
      removalPolicy: cdk.RemovalPolicy.DESTROY,
      deletionProtection: false,
      backupRetention: cdk.Duration.days(1),
      storageEncrypted: true,
    });

    const adminSecret = new secretsmanager.Secret(this, "AdminSecret", {
      secretName: "kcspa/keycloak/admin",
      generateSecretString: {
        secretStringTemplate: JSON.stringify({ username: "admin" }),
        generateStringKey: "password",
        excludePunctuation: true,
        passwordLength: 24,
      },
    });

    const useHttps = dns !== undefined;
    const keycloakHost = dns ? `auth.${dns.domainName}` : undefined;
    const hostedZone = dns
      ? route53.HostedZone.fromHostedZoneAttributes(this, "Zone", {
          hostedZoneId: dns.hostedZoneId,
          zoneName: dns.hostedZoneName,
        })
      : undefined;
    const cert =
      hostedZone && keycloakHost
        ? new acm.Certificate(this, "Cert", {
            domainName: keycloakHost,
            validation: acm.CertificateValidation.fromDns(hostedZone),
          })
        : undefined;

    const albSg = new ec2.SecurityGroup(this, "AlbSg", { vpc, allowAllOutbound: true });
    albSg.addIngressRule(ec2.Peer.anyIpv4(), ec2.Port.tcp(80), "http");
    if (useHttps) albSg.addIngressRule(ec2.Peer.anyIpv4(), ec2.Port.tcp(443), "https");

    const alb = new elbv2.ApplicationLoadBalancer(this, "Alb", {
      vpc,
      internetFacing: true,
      securityGroup: albSg,
    });

    this.publicUrl = useHttps ? `https://${keycloakHost}` : `http://${alb.loadBalancerDnsName}`;
    this.issuer = `${this.publicUrl}/realms/spa-poc`;

    const cluster = new ecs.Cluster(this, "Cluster", {
      vpc,
      containerInsightsV2: ecs.ContainerInsights.ENABLED,
    });

    const taskDef = new ecs.FargateTaskDefinition(this, "Task", {
      cpu: 1024,
      memoryLimitMiB: 2048,
    });

    taskDef.addContainer("keycloak", {
      image: ecs.ContainerImage.fromRegistry("quay.io/keycloak/keycloak:26.0"),
      command: ["start", "--http-enabled=true"],
      environment: {
        KC_DB: "postgres",
        KC_DB_URL_HOST: db.dbInstanceEndpointAddress,
        KC_DB_URL_PORT: db.dbInstanceEndpointPort,
        KC_DB_URL_DATABASE: "keycloak",
        KC_HEALTH_ENABLED: "true",
        KC_METRICS_ENABLED: "true",
        KC_HOSTNAME: this.publicUrl,
        KC_HOSTNAME_STRICT: "false",
        KC_HTTP_ENABLED: "true",
        KC_PROXY_HEADERS: "xforwarded",
      },
      secrets: {
        KC_DB_USERNAME: ecs.Secret.fromSecretsManager(dbSecret, "username"),
        KC_DB_PASSWORD: ecs.Secret.fromSecretsManager(dbSecret, "password"),
        KEYCLOAK_ADMIN: ecs.Secret.fromSecretsManager(adminSecret, "username"),
        KEYCLOAK_ADMIN_PASSWORD: ecs.Secret.fromSecretsManager(adminSecret, "password"),
      },
      logging: ecs.LogDrivers.awsLogs({
        streamPrefix: "keycloak",
        logRetention: logs.RetentionDays.ONE_WEEK,
      }),
      portMappings: [{ containerPort: 8080 }],
    });

    const serviceSg = new ec2.SecurityGroup(this, "ServiceSg", { vpc, allowAllOutbound: true });
    serviceSg.addIngressRule(albSg, ec2.Port.tcp(8080), "alb -> keycloak");

    const service = new ecs.FargateService(this, "Service", {
      cluster,
      taskDefinition: taskDef,
      desiredCount: 1,
      assignPublicIp: false,
      vpcSubnets: { subnetType: ec2.SubnetType.PRIVATE_WITH_EGRESS },
      securityGroups: [serviceSg],
      circuitBreaker: { rollback: true },
      healthCheckGracePeriod: cdk.Duration.minutes(5),
      minHealthyPercent: 0,
    });
    db.connections.allowDefaultPortFrom(service, "keycloak -> rds");

    const targetGroup = new elbv2.ApplicationTargetGroup(this, "Tg", {
      vpc,
      port: 8080,
      protocol: elbv2.ApplicationProtocol.HTTP,
      targetType: elbv2.TargetType.IP,
      targets: [service],
      healthCheck: {
        path: "/realms/master",
        healthyHttpCodes: "200,302",
        interval: cdk.Duration.seconds(30),
        timeout: cdk.Duration.seconds(10),
      },
      deregistrationDelay: cdk.Duration.seconds(30),
    });

    if (useHttps && cert) {
      alb.addListener("Http", {
        port: 80,
        defaultAction: elbv2.ListenerAction.redirect({ protocol: "HTTPS", port: "443" }),
      });
      alb.addListener("Https", {
        port: 443,
        certificates: [cert],
        sslPolicy: elbv2.SslPolicy.RECOMMENDED_TLS,
        defaultAction: elbv2.ListenerAction.forward([targetGroup]),
      });
    } else {
      alb.addListener("Http", {
        port: 80,
        defaultAction: elbv2.ListenerAction.forward([targetGroup]),
      });
    }

    if (hostedZone && keycloakHost) {
      new route53.ARecord(this, "AliasRecord", {
        zone: hostedZone,
        recordName: keycloakHost,
        target: route53.RecordTarget.fromAlias(new targets.LoadBalancerTarget(alb)),
      });
    }

    new cdk.CfnOutput(this, "AlbDns", { value: alb.loadBalancerDnsName });
    new cdk.CfnOutput(this, "Issuer", { value: this.issuer });
    new cdk.CfnOutput(this, "AdminSecretArn", { value: adminSecret.secretArn });
  }
}
