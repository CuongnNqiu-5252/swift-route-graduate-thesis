package com.swiftroute.notificationservice.config;

import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

import org.springframework.amqp.AmqpRejectAndDontRequeueException;
import org.springframework.amqp.core.AnonymousQueue;
import org.springframework.amqp.core.Binding;
import org.springframework.amqp.core.BindingBuilder;
import org.springframework.amqp.core.Declarable;
import org.springframework.amqp.core.Declarables;
import org.springframework.amqp.core.FanoutExchange;
import org.springframework.amqp.core.Queue;
import org.springframework.amqp.core.QueueBuilder;
import org.springframework.amqp.core.TopicExchange;
import org.springframework.amqp.rabbit.config.RetryInterceptorBuilder;
import org.springframework.amqp.rabbit.config.SimpleRabbitListenerContainerFactory;
import org.springframework.amqp.rabbit.connection.ConnectionFactory;
import org.springframework.amqp.rabbit.retry.MessageRecoverer;
import org.springframework.amqp.rabbit.retry.RejectAndDontRequeueRecoverer;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.boot.amqp.autoconfigure.SimpleRabbitListenerContainerFactoryConfigurer;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.dao.DataAccessException;

import com.swiftroute.notificationservice.service.recipient.RecipientDeliveryOutcomes;

/**
 * Centralized RabbitMQ topology (exchanges, queues, DLQs, bindings) and retry listener
 * factories for notification-service.
 */
@Configuration(proxyBeanMethods = false)
public class NotificationRabbitConfig {

    public static final String EVENTS_EXCHANGE = "swiftroute.events";

    // Tenant workflow, operational alerts, and platform audit live stream
    public static final String TENANT_WORKFLOW_QUEUE = "notification.tenant-workflow";
    public static final String OPS_ALERT_QUEUE = "notification.operational-alerts";
    public static final String PLATFORM_AUDIT_EVENT = "platform.audit-recorded.v1";

    // Recipient delivery notifications
    public static final String RECIPIENT_DELIVERY_QUEUE = "notification.recipient-delivery-started";
    public static final String RECIPIENT_DELIVERY_FAILED_QUEUE = RECIPIENT_DELIVERY_QUEUE + ".failed";
    public static final String RECIPIENT_DELIVERY_DLX = "swiftroute.recipient-delivery-started.dlx";
    public static final String RECIPIENT_DELIVERY_STARTED = "order.delivery_started.v1";
    public static final String RECIPIENT_DELIVERY_FAILED = "order.recipient_delivery_failed.v1";
    public static final String RECIPIENT_DELIVERY_COMPLETED = "order.recipient_delivery_completed.v1";

    // Tracking email notifications
    public static final String TRACKING_EMAIL_QUEUE = "notification.tracking-email";
    public static final String TRACKING_EMAIL_FAILED_QUEUE = TRACKING_EMAIL_QUEUE + ".failed";
    public static final String TRACKING_EMAIL_DLX = "swiftroute.tracking-email.dlx";
    public static final String TRACKING_EMAIL_REQUESTED = "order.tracking_email_requested.v1";

    public static final String DRIVER_PUSH_QUEUE = "notification.driver-assignment-push";

    @Bean
    public TopicExchange swiftrouteEventsExchange() {
        return new TopicExchange(EVENTS_EXCHANGE, true, false);
    }

    // Each SSE-serving instance needs its own copy; a shared competing queue
    // would update only one instance's connected administrators.
    @Bean
    public Queue platformAuditLiveQueue() {
        return new AnonymousQueue();
    }

    @Bean
    public Binding platformAuditBinding(
            @Qualifier("platformAuditLiveQueue") Queue queue,
            TopicExchange swiftrouteEventsExchange) {
        return BindingBuilder.bind(queue).to(swiftrouteEventsExchange).with(PLATFORM_AUDIT_EVENT);
    }

    @Bean
    public Declarables tenantNotifications(TopicExchange swiftrouteEventsExchange) {
        Queue workflowQueue = new Queue(TENANT_WORKFLOW_QUEUE, true);
        Queue opsQueue = new Queue(OPS_ALERT_QUEUE, true);
        return new Declarables(
                workflowQueue,
                opsQueue,
                BindingBuilder.bind(workflowQueue).to(swiftrouteEventsExchange).with("tenant.#"),
                BindingBuilder.bind(workflowQueue).to(swiftrouteEventsExchange).with("user.email_verification.v1"),
                BindingBuilder.bind(workflowQueue).to(swiftrouteEventsExchange).with("user.password_reset_requested.v1"),
                BindingBuilder.bind(opsQueue).to(swiftrouteEventsExchange).with("plan.#"),
                BindingBuilder.bind(opsQueue).to(swiftrouteEventsExchange).with("route.#"),
                BindingBuilder.bind(opsQueue).to(swiftrouteEventsExchange).with("assignment.#"),
                BindingBuilder.bind(opsQueue).to(swiftrouteEventsExchange).with("delivery.#"),
                BindingBuilder.bind(opsQueue).to(swiftrouteEventsExchange).with("order.delivery_completed.v1"),
                BindingBuilder.bind(opsQueue).to(swiftrouteEventsExchange).with("incident.resolved"),
                BindingBuilder.bind(opsQueue).to(swiftrouteEventsExchange).with("return.#"),
                BindingBuilder.bind(opsQueue).to(swiftrouteEventsExchange).with("settlement.#"),
                BindingBuilder.bind(opsQueue).to(swiftrouteEventsExchange).with("driver.unavailable_recovery"),
                BindingBuilder.bind(opsQueue).to(swiftrouteEventsExchange).with("driver.profile_reviewed"));
    }

    @Bean
    public Declarables recipientDeliveryTopology(TopicExchange swiftrouteEventsExchange) {
        return durableQueueWithDlq(
                swiftrouteEventsExchange,
                RECIPIENT_DELIVERY_QUEUE,
                RECIPIENT_DELIVERY_FAILED_QUEUE,
                RECIPIENT_DELIVERY_DLX,
                RECIPIENT_DELIVERY_STARTED,
                RECIPIENT_DELIVERY_FAILED,
                RECIPIENT_DELIVERY_COMPLETED);
    }

    @Bean
    public Declarables trackingEmailTopology(TopicExchange swiftrouteEventsExchange) {
        return durableQueueWithDlq(
                swiftrouteEventsExchange,
                TRACKING_EMAIL_QUEUE,
                TRACKING_EMAIL_FAILED_QUEUE,
                TRACKING_EMAIL_DLX,
                TRACKING_EMAIL_REQUESTED);
    }

    @Bean
    @ConditionalOnProperty(name = "driver-push.enabled", havingValue = "true")
    public Declarables driverPushTopology(TopicExchange swiftrouteEventsExchange) {
        return durableQueueWithDlq(
                swiftrouteEventsExchange,
                DRIVER_PUSH_QUEUE,
                DRIVER_PUSH_QUEUE + ".failed",
                "swiftroute.driver-assignment-push.dlx",
                "plan.dispatched",
                "route.updated");
    }

    @Bean
    public SimpleRabbitListenerContainerFactory recipientDeliveryListenerFactory(
            SimpleRabbitListenerContainerFactoryConfigurer configurer,
            ConnectionFactory connectionFactory,
            RecipientDeliveryOutcomes outcomes) {
        MessageRecoverer reject = new RejectAndDontRequeueRecoverer();
        return retryListenerFactory(configurer, connectionFactory, (message, cause) -> {
            String id = message.getMessageProperties().getMessageId();
            if (id != null) {
                try {
                    outcomes.record(UUID.fromString(id), RecipientDeliveryOutcomes.State.FAILED);
                } catch (IllegalArgumentException | DataAccessException ignored) {
                    // The dead letter remains available when the outcome cannot be recorded.
                }
            }
            reject.recover(message, cause);
        });
    }

    @Bean
    public SimpleRabbitListenerContainerFactory retryingNotificationListenerFactory(
            SimpleRabbitListenerContainerFactoryConfigurer configurer,
            ConnectionFactory connectionFactory) {
        return retryListenerFactory(configurer, connectionFactory, new RejectAndDontRequeueRecoverer());
    }

    private static Declarables durableQueueWithDlq(
            TopicExchange events,
            String queueName,
            String failedQueueName,
            String dlxName,
            String... routingKeys) {
        FanoutExchange deadLetters = new FanoutExchange(dlxName);
        Queue mainQueue = QueueBuilder.durable(queueName).deadLetterExchange(dlxName).build();
        Queue failedQueue = QueueBuilder.durable(failedQueueName).build();

        List<Declarable> declarables = new ArrayList<>();
        declarables.add(deadLetters);
        declarables.add(mainQueue);
        declarables.add(failedQueue);
        for (String routingKey : routingKeys) {
            declarables.add(BindingBuilder.bind(mainQueue).to(events).with(routingKey));
        }
        declarables.add(BindingBuilder.bind(failedQueue).to(deadLetters));
        return new Declarables(declarables);
    }

    private static SimpleRabbitListenerContainerFactory retryListenerFactory(
            SimpleRabbitListenerContainerFactoryConfigurer configurer,
            ConnectionFactory connectionFactory,
            MessageRecoverer recoverer) {
        var factory = new SimpleRabbitListenerContainerFactory();
        configurer.configure(factory, connectionFactory);
        factory.setDefaultRequeueRejected(false);
        factory.setAdviceChain(RetryInterceptorBuilder.stateless()
                .configureRetryPolicy(policy -> policy
                        .excludes(AmqpRejectAndDontRequeueException.class)
                        .maxRetries(2)
                        .delay(Duration.ofSeconds(1))
                        .multiplier(2))
                .recoverer(recoverer)
                .build());
        return factory;
    }
}
