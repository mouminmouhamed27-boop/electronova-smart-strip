const config = require('../config');
const storage = require('./storageService');
const mqttService = require('./mqttService');
const voiceService = require('./voiceService');

/**
 * Direct Cloud-to-Cloud Webhook Service for Google Assistant (Smart Home) & Amazon Alexa
 * (Custom Skill HTTPS + Smart Home v3 Directives)
 * Eliminates extra third-party hops so voice commands execute straight against ESP32 /ws/device.
 */
class AssistantWebhookService {
  _getDeviceEndpoints() {
    mqttService.syncOfflineIfStale('assistant_state_check');
    const dev = storage.getDeviceState();
    const outlets = (dev.outlets || []).map((o) => ({
      id: `electronova-outlet-${o.id}`,
      outletId: o.id,
      isAll: false,
      name: o.name || `Outlet ${o.id}`,
      state: Boolean(o.state),
      isProtected: Boolean(o.isProtected),
      priority: o.priority || o.id
    }));

    if (config.assistants?.includeMasterSwitch !== false) {
      const anyOn = outlets.some((o) => o.state);
      outlets.push({
        id: 'electronova-all',
        outletId: 'all',
        isAll: true,
        name: 'Power Strip All Outlets',
        state: anyOn,
        isProtected: false,
        priority: 0
      });
    }
    return { dev, outlets };
  }

  _parseEndpointTarget(deviceId) {
    const clean = String(deviceId || '').trim().toLowerCase();
    if (clean === 'electronova-all' || clean === 'all') {
      return { type: 'all' };
    }
    const m = clean.match(/^electronova-outlet-([1-4])$/) || clean.match(/^([1-4])$/);
    if (m) {
      return { type: 'outlet', id: parseInt(m[1], 10) };
    }
    return null;
  }

  _mapSafetyErrorToGoogleCode(err) {
    const msg = String(err?.message || '').toLowerCase();
    if (err?.status === 503 || msg.includes('offline') || msg.includes('connected')) return 'deviceOffline';
    if (msg.includes('overheat') || msg.includes('65°c')) return 'overheating';
    if (msg.includes('overload') || msg.includes('latch')) return 'transientError';
    if (msg.includes('sensor')) return 'hardwareFailure';
    return 'deviceOffline';
  }

  _mapSafetyErrorToAlexaType(err) {
    const msg = String(err?.message || '').toLowerCase();
    if (err?.status === 503 || msg.includes('offline') || msg.includes('connected')) return 'ENDPOINT_UNREACHABLE';
    if (msg.includes('overheat') || msg.includes('65°c')) return 'TEMPERATURE_VALUE_OUT_OF_RANGE';
    if (msg.includes('sensor')) return 'HARDWARE_MALFUNCTION';
    return 'INTERNAL_ERROR';
  }

  // ═══════════════════════════════════════════════════════════
  //  1) Direct Google Smart Home Fulfillment (SYNC / QUERY / EXECUTE / DISCONNECT)
  // ═══════════════════════════════════════════════════════════
  async handleGoogleSmartHome(body, user = { id: 'admin_1' }) {
    const requestId = body?.requestId || `req_${Date.now()}`;
    const input = Array.isArray(body?.inputs) ? body.inputs[0] : null;
    const intent = input?.intent || '';

    if (intent === 'action.devices.SYNC') {
      const { dev, outlets } = this._getDeviceEndpoints();
      const fw = dev.diagnostics?.firmwareVersion || '3.0.0-unified';
      const devices = outlets.map((ep) => ({
        id: ep.id,
        type: 'action.devices.types.OUTLET',
        traits: ['action.devices.traits.OnOff'],
        name: {
          defaultNames: [ep.isAll ? 'ElectroNova Power Strip' : `ElectroNova Outlet ${ep.outletId}`],
          name: ep.name,
          nicknames: ep.isAll
            ? ['Power Strip', 'All Outlets', 'المشترك', 'كل المخارج']
            : [`Outlet ${ep.outletId}`, `Socket ${ep.outletId}`, `مخرج ${ep.outletId}`, ep.name]
        },
        willReportState: false,
        deviceInfo: {
          manufacturer: 'ElectroNova Al-Azhar Engineering',
          model: 'EN-ESP32-4CH',
          hwVersion: '3.0',
          swVersion: fw
        }
      }));

      return {
        requestId,
        payload: {
          agentUserId: String(user.id || 'admin_1'),
          devices
        }
      };
    }

    if (intent === 'action.devices.QUERY') {
      const { dev, outlets } = this._getDeviceEndpoints();
      const requested = Array.isArray(input?.payload?.devices) ? input.payload.devices : [];
      const devicesMap = {};

      for (const reqDev of requested) {
        const match = outlets.find((ep) => ep.id === reqDev.id);
        if (!match) {
          devicesMap[reqDev.id] = { status: 'ERROR', errorCode: 'deviceNotFound', online: false };
          continue;
        }
        devicesMap[reqDev.id] = {
          status: dev.isOnline ? 'SUCCESS' : 'OFFLINE',
          online: Boolean(dev.isOnline),
          on: Boolean(match.state)
        };
      }

      return {
        requestId,
        payload: { devices: devicesMap }
      };
    }

    if (intent === 'action.devices.EXECUTE') {
      const commands = Array.isArray(input?.payload?.commands) ? input.payload.commands : [];
      const results = [];

      await Promise.all(
        commands.map(async (cmd) => {
          const devList = Array.isArray(cmd.devices) ? cmd.devices : [];
          const execList = Array.isArray(cmd.execution) ? cmd.execution : [];
          const onOffExec = execList.find((e) => e.command === 'action.devices.commands.OnOff') || execList[0];
          const targetIds = devList.map((d) => d.id);

          if (!onOffExec || typeof onOffExec.params?.on !== 'boolean') {
            results.push({ ids: targetIds, status: 'ERROR', errorCode: 'functionNotSupported' });
            return;
          }

          const desiredState = Boolean(onOffExec.params.on);
          await Promise.all(
            targetIds.map(async (devId) => {
              const target = this._parseEndpointTarget(devId);
              if (!target) {
                results.push({ ids: [devId], status: 'ERROR', errorCode: 'deviceNotFound' });
                return;
              }
              try {
                if (target.type === 'all') {
                  mqttService.setAllOutlets(desiredState, 'google_direct');
                } else {
                  mqttService.setOutletState(target.id, desiredState, 'google_direct');
                }
                results.push({
                  ids: [devId],
                  status: 'SUCCESS',
                  states: { online: true, on: desiredState }
                });
              } catch (err) {
                storage.logEvent({
                  source: 'google_direct',
                  action: 'voice_command_blocked',
                  details: { outletId: target.type === 'all' ? 'all' : target.id, targetState: desiredState, reason: err.message }
                });
                results.push({
                  ids: [devId],
                  status: 'ERROR',
                  errorCode: this._mapSafetyErrorToGoogleCode(err)
                });
              }
            })
          );
        })
      );

      return {
        requestId,
        payload: { commands: results }
      };
    }

    if (intent === 'action.devices.DISCONNECT') {
      return { requestId, payload: {} };
    }

    return {
      requestId,
      payload: { errorCode: 'protocolError' }
    };
  }

  // ═══════════════════════════════════════════════════════════
  //  2) Direct Amazon Alexa Handler (Smart Home v3 + Custom Skill HTTPS)
  // ═══════════════════════════════════════════════════════════
  async handleAlexaRequest(body, { resolveAuthToken } = {}) {
    if (body?.directive) {
      return this._handleAlexaSmartHomeDirective(body.directive, { resolveAuthToken });
    }
    if (body?.request) {
      return this._handleAlexaCustomSkill(body);
    }
    return {
      version: '1.0',
      response: {
        outputSpeech: { type: 'PlainText', text: 'Invalid Alexa payload.' },
        shouldEndSession: true
      }
    };
  }

  async _handleAlexaSmartHomeDirective(directive, { resolveAuthToken } = {}) {
    const header = directive?.header || {};
    const ns = header.namespace || '';
    const name = header.name || '';
    const messageId = header.messageId || `msg_${Date.now()}`;
    const correlationToken = header.correlationToken;
    const endpointId = directive?.endpoint?.endpointId;
    const scopeToken = directive?.endpoint?.scope?.token || directive?.payload?.scope?.token;

    if (ns === 'Alexa.Authorization' && name === 'AcceptGrant') {
      return {
        event: {
          header: {
            namespace: 'Alexa.Authorization',
            name: 'AcceptGrant.Response',
            payloadVersion: '3',
            messageId
          },
          payload: {}
        }
      };
    }

    if (typeof resolveAuthToken === 'function') {
      const user = scopeToken ? resolveAuthToken(scopeToken) : null;
      if (!user) {
        return {
          event: {
            header: {
              namespace: 'Alexa',
              name: 'ErrorResponse',
              payloadVersion: '3',
              messageId,
              ...(correlationToken ? { correlationToken } : {})
            },
            payload: { type: 'INVALID_AUTHORIZATION_CREDENTIAL', message: 'Invalid or expired OAuth token.' }
          }
        };
      }
    }

    if (ns === 'Alexa.Discovery' && name === 'Discover') {
      const { dev, outlets } = this._getDeviceEndpoints();
      const fw = dev.diagnostics?.firmwareVersion || '3.0.0-unified';
      const endpoints = outlets.map((ep) => ({
        endpointId: ep.id,
        manufacturerName: 'ElectroNova Al-Azhar Engineering',
        friendlyName: ep.isAll ? 'Power Strip' : ep.name,
        description: ep.isAll ? 'ElectroNova Master 4-Outlet Power Strip' : `ElectroNova Outlet ${ep.outletId}`,
        displayCategories: ['SMARTPLUG'],
        additionalAttributes: {
          manufacturer: 'ElectroNova',
          model: 'EN-ESP32-4CH',
          softwareVersion: fw
        },
        capabilities: [
          { type: 'AlexaInterface', interface: 'Alexa', version: '3' },
          {
            type: 'AlexaInterface',
            interface: 'Alexa.PowerController',
            version: '3',
            properties: {
              supported: [{ name: 'powerState' }],
              proactivelyReported: false,
              retrievable: true
            }
          },
          {
            type: 'AlexaInterface',
            interface: 'Alexa.EndpointHealth',
            version: '3.2',
            properties: {
              supported: [{ name: 'connectivity' }],
              proactivelyReported: false,
              retrievable: true
            }
          }
        ]
      }));

      return {
        event: {
          header: {
            namespace: 'Alexa.Discovery',
            name: 'Discover.Response',
            payloadVersion: '3',
            messageId
          },
          payload: { endpoints }
        }
      };
    }

    if (ns === 'Alexa.PowerController' && (name === 'TurnOn' || name === 'TurnOff')) {
      const target = this._parseEndpointTarget(endpointId);
      if (!target) {
        return {
          event: {
            header: {
              namespace: 'Alexa',
              name: 'ErrorResponse',
              payloadVersion: '3',
              messageId,
              ...(correlationToken ? { correlationToken } : {}),
              endpoint: { endpointId }
            },
            payload: { type: 'NO_SUCH_ENDPOINT', message: `Unknown endpoint: ${endpointId}` }
          }
        };
      }

      const desiredState = name === 'TurnOn';
      try {
        if (target.type === 'all') {
          mqttService.setAllOutlets(desiredState, 'alexa_direct');
        } else {
          mqttService.setOutletState(target.id, desiredState, 'alexa_direct');
        }

        const timeOfSample = new Date().toISOString();
        return {
          event: {
            header: {
              namespace: 'Alexa',
              name: 'Response',
              payloadVersion: '3',
              messageId,
              ...(correlationToken ? { correlationToken } : {})
            },
            endpoint: { endpointId },
            payload: {}
          },
          context: {
            properties: [
              {
                namespace: 'Alexa.PowerController',
                name: 'powerState',
                value: desiredState ? 'ON' : 'OFF',
                timeOfSample,
                uncertaintyInMilliseconds: 50
              },
              {
                namespace: 'Alexa.EndpointHealth',
                name: 'connectivity',
                value: { value: 'OK' },
                timeOfSample,
                uncertaintyInMilliseconds: 50
              }
            ]
          }
        };
      } catch (err) {
        return {
          event: {
            header: {
              namespace: 'Alexa',
              name: 'ErrorResponse',
              payloadVersion: '3',
              messageId,
              ...(correlationToken ? { correlationToken } : {})
            },
            endpoint: { endpointId },
            payload: {
              type: this._mapSafetyErrorToAlexaType(err),
              message: err.message
            }
          }
        };
      }
    }

    if (ns === 'Alexa' && name === 'ReportState') {
      const { dev, outlets } = this._getDeviceEndpoints();
      const match = outlets.find((ep) => ep.id === endpointId);
      if (!match) {
        return {
          event: {
            header: {
              namespace: 'Alexa',
              name: 'ErrorResponse',
              payloadVersion: '3',
              messageId,
              ...(correlationToken ? { correlationToken } : {})
            },
            payload: { type: 'NO_SUCH_ENDPOINT', message: `Unknown endpoint: ${endpointId}` }
          }
        };
      }

      const timeOfSample = new Date().toISOString();
      return {
        event: {
          header: {
            namespace: 'Alexa',
            name: 'StateReport',
            payloadVersion: '3',
            messageId,
            ...(correlationToken ? { correlationToken } : {})
          },
          endpoint: { endpointId },
          payload: {}
        },
        context: {
          properties: [
            {
              namespace: 'Alexa.PowerController',
              name: 'powerState',
              value: match.state ? 'ON' : 'OFF',
              timeOfSample,
              uncertaintyInMilliseconds: 100
            },
            {
              namespace: 'Alexa.EndpointHealth',
              name: 'connectivity',
              value: { value: dev.isOnline ? 'OK' : 'UNREACHABLE' },
              timeOfSample,
              uncertaintyInMilliseconds: 100
            }
          ]
        }
      };
    }

    return {
      event: {
        header: {
          namespace: 'Alexa',
          name: 'ErrorResponse',
          payloadVersion: '3',
          messageId
        },
        payload: { type: 'INVALID_DIRECTIVE', message: `Unsupported directive: ${ns}.${name}` }
      }
    };
  }

  async _handleAlexaCustomSkill(body) {
    const req = body.request || {};
    const type = req.type;
    const locale = String(req.locale || 'en-US').toLowerCase();
    const isAr = locale.startsWith('ar');

    const respond = (text, endSession = true) => ({
      version: '1.0',
      response: {
        outputSpeech: { type: 'PlainText', text },
        shouldEndSession: endSession
      }
    });

    if (type === 'LaunchRequest') {
      return respond(
        isAr
          ? 'مرحباً بك في المشترك الذكي إلكترونوفا. قل شغل الراوتر أو اقفل الكل أو اسأل عن الحالة.'
          : 'ElectroNova Smart Power Strip is ready. Say turn on router, turn off outlet 2, or ask for status.',
        false
      );
    }

    if (type === 'SessionEndedRequest') {
      return { version: '1.0', response: { shouldEndSession: true } };
    }

    if (type !== 'IntentRequest') {
      return respond('Unsupported Alexa request.', true);
    }

    const intent = req.intent || {};
    const intentName = intent.name || '';
    const slots = intent.slots || {};

    if (intentName === 'AMAZON.HelpIntent') {
      return respond('You can say turn on router, turn off outlet two, turn off all, or what is the power status.', false);
    }
    if (intentName === 'AMAZON.StopIntent' || intentName === 'AMAZON.CancelIntent') {
      return respond('Goodbye.', true);
    }

    // Build utterance text from structured slots or raw utterance slot
    const slotText = (slotKey) => {
      const s = slots[slotKey];
      const resVal = s?.resolutions?.resolutionsPerAuthority?.[0]?.values?.[0]?.value?.name;
      return String(resVal || s?.value || '').trim();
    };

    let transcript = slotText('command') || slotText('utterance') || slotText('query');
    if (!transcript) {
      const actionSlot = slotText('action') || slotText('state');
      const targetSlot = slotText('outlet') || slotText('device') || slotText('number');
      if (intentName === 'TurnOnIntent') transcript = `turn on ${targetSlot || 'all'}`;
      else if (intentName === 'TurnOffIntent') transcript = `turn off ${targetSlot || 'all'}`;
      else if (intentName === 'AllOutletsIntent') transcript = `${actionSlot || 'turn off'} all`;
      else if (intentName === 'GetStatusIntent' || intentName === 'TemperatureIntent' || intentName === 'PowerIntent') {
        transcript = intentName === 'TemperatureIntent' ? 'temperature' : intentName === 'PowerIntent' ? 'power' : 'status';
      } else if (actionSlot || targetSlot) {
        transcript = `${actionSlot} ${targetSlot}`.trim();
      }
    }

    if (!transcript) {
      return respond('I did not catch which outlet to control. Try saying turn on outlet 1.', false);
    }

    const parsed = await voiceService.converseWithVoice({
      transcript,
      language: isAr ? 'ar' : 'en',
      fastFirst: true,
      speak: false
    });

    if (!parsed.matched) {
      return respond(
        isAr ? 'لم أفهم الأمر، جرّب قول شغل الراوتر أو ما حالة المشترك.' : 'I could not understand that command. Try turn on router or check status.',
        false
      );
    }

    if (parsed.statusOnly || !parsed.actions?.length) {
      return respond(isAr ? parsed.feedbackAr : parsed.feedbackEn, true);
    }

    try {
      for (const act of parsed.actions) {
        if (act.type === 'all') mqttService.setAllOutlets(act.state, 'alexa_custom');
        else if (act.type === 'outlet') mqttService.setOutletState(act.id, act.state, 'alexa_custom');
      }
      return respond(isAr ? parsed.feedbackAr : parsed.feedbackEn, true);
    } catch (err) {
      return respond(
        err.status === 503
          ? 'The ElectroNova power strip is currently offline. Please check its Wi-Fi connection.'
          : `Command blocked by ElectroNova safety engine: ${err.message}`,
        true
      );
    }
  }
}

module.exports = new AssistantWebhookService();
