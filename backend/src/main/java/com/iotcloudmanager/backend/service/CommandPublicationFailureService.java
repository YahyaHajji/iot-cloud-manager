package com.iotcloudmanager.backend.service;

import com.iotcloudmanager.backend.entity.DeviceCommandStatus;
import com.iotcloudmanager.backend.repository.DeviceCommandRepository;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import java.util.UUID;

@Service
public class CommandPublicationFailureService {
    private static final Logger log = LoggerFactory.getLogger(CommandPublicationFailureService.class);
    private final DeviceCommandRepository commandRepository;

    public CommandPublicationFailureService(DeviceCommandRepository commandRepository) {
        this.commandRepository = commandRepository;
    }

    @Transactional(propagation = Propagation.REQUIRES_NEW)
    public void markFailed(UUID commandId, RuntimeException cause) {
        log.error("MQTT publication failed for command {}", commandId, cause);
        commandRepository.findByCommandId(commandId).ifPresent(command -> {
            if (command.getStatus() == DeviceCommandStatus.PENDING) {
                command.setStatus(DeviceCommandStatus.FAILED);
                command.setAcknowledgedAt(null);
                commandRepository.save(command);
            }
        });
    }
}
