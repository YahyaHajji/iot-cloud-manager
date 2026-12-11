# Simulateur MQTT

Le simulateur publie la télémétrie et le statut de chaque capteur sur
`iot/devices/<deviceId>/...`. Le broker doit avoir l'authentification activée.
Chaque capteur utilise son `deviceId` comme nom d'utilisateur MQTT; son mot de
passe doit être fourni dans `SIMULATOR_SENSORS`. Il n'y a pas de mot de passe
par défaut.

## Variables d'environnement

| Variable | Obligatoire | Valeur par défaut | Description |
| --- | --- | --- | --- |
| `MQTT_HOST` | non | `localhost` | Hôte du broker MQTT |
| `MQTT_PORT` | non | `1883` | Port du broker MQTT |
| `MQTT_TLS` | non | `false` | Active TLS avec les certificats CA de confiance du système (`true` ou `false`) |
| `MQTT_CA_CERTS` | non | certificats système | Chemin du certificat CA PEM à utiliser lorsque TLS est activé |
| `SIMULATOR_SENSORS` | oui | aucune | Tableau JSON de capteurs avec `deviceId`, `intervalSec`, `password` et, facultativement, `types` et `silentAfter` |
| `HEARTBEAT_INTERVAL_SEC` | non | `30` | Intervalle des messages de statut online, de 1 à 3600 secondes |
| `ANOMALY_EVERY_N` | non | `0` (désactivé) | Une température de 45 °C est envoyée à chaque N-ième mesure; `0` désactive le mode |

Les types disponibles sont `temperature`, `humidity`, `pressure`, `co2`,
`water_volume` et `presence`. Leurs valeurs respectent les plages du
[contrat MQTT](../CONTRAT_MQTT.md); les valeurs normales simulées sont plus
resserrées pour ressembler à des mesures réalistes. `water_volume` augmente
progressivement à chaque message. Si `types` est omis, le simulateur conserve
le comportement existant : température et humidité.

Exemple de structure, avec un mot de passe factice à remplacer localement :

```json
[
  {
    "deviceId": "sensor-room-01",
    "intervalSec": 5,
    "password": "CHANGE_ME",
    "types": ["temperature", "humidity", "co2"]
  }
]
```

Les identifiants doivent correspondre aux utilisateurs du passwordfile Mosquitto.
Les ACL autorisent un capteur à publier uniquement dans ses propres topics.
N'ajoutez jamais de vrais mots de passe à Git ou à un fichier d'exemple versionné.

## Lancement local

Installez les dépendances, définissez les variables dans votre environnement
local, puis démarrez le simulateur :

```sh
python -m pip install -r simulator/requirements.txt
python simulator/simulateur.py
```

Exemple de configuration pour un broker local. Remplacez `CHANGE_ME` par un
mot de passe de test local qui correspond au compte créé avec `mosquitto_passwd` :

```sh
export MQTT_HOST=localhost
export MQTT_PORT=1883
export MQTT_TLS=false
export SIMULATOR_SENSORS='[{"deviceId":"sensor-room-01","intervalSec":5,"password":"CHANGE_ME","types":["temperature","humidity","co2"]}]'
export HEARTBEAT_INTERVAL_SEC=30
export ANOMALY_EVERY_N=5
python simulator/simulateur.py
```

Pour un broker TLS, utilisez son nom DNS correspondant au certificat, le port
TLS (généralement `8883`) et `MQTT_TLS=true`. Le simulateur vérifie le certificat
du broker avec les autorités de certification du système.

Le mode anomalie est facultatif; supprimez `ANOMALY_EVERY_N` ou mettez-le à `0`
pour le désactiver.

## Connexion TLS au broker de démonstration

Le broker distant accepte TLS sur le port `8883`. Le nom d'hôte doit être
fourni sans le préfixe `ssl://`; Paho active TLS grâce à `MQTT_TLS` :

```sh
export MQTT_HOST=iot-manager-yahya.duckdns.org
export MQTT_PORT=8883
export MQTT_TLS=true
export MQTT_CA_CERTS=/etc/letsencrypt/live/iot-manager-yahya.duckdns.org/chain.pem
```

Le certificat CA doit être lisible depuis l'environnement qui exécute le
simulateur. Ne désactivez pas la vérification TLS sur un broker réel.

## Scénario de démo pour la soutenance

Créer ces capteurs dans l'application avant de lancer le simulateur; utiliser
leurs identifiants et mots de passe MQTT correspondants. Configurer l'alerte
de `sensor-room-01` sur une température supérieure à `27 °C`.

| Capteur | Types et valeurs normales | Seuil d'alerte | Résultat attendu |
| --- | --- | --- | --- |
| `sensor-room-01` | Température `20–26 °C`, humidité `35–65 %` | Température `> 27 °C` | Avec `ANOMALY_EVERY_N=5`, une mesure à `45 °C` (toujours dans la plage contractuelle) déclenche l'alerte à chaque cinquième publication. |
| `sensor-air-01` | CO₂ `400–2000 ppm`, pression `980–1030 hPa` | CO₂ `> 2000 ppm` | Mesures visibles dans le dashboard; aucune alerte CO₂ attendue. |
| `water-meter-01` | Volume d'eau cumulé croissant (`L`), présence `0` ou `1` | — | Les mesures du compteur ne diminuent pas et la présence reste binaire. |

Configuration `SIMULATOR_SENSORS` correspondante (remplacer les mots de passe
factices localement) :

```json
[
  {"deviceId":"sensor-room-01","intervalSec":5,"password":"CHANGE_ME","types":["temperature","humidity"]},
  {"deviceId":"sensor-air-01","intervalSec":5,"password":"CHANGE_ME","types":["co2","pressure"]},
  {"deviceId":"water-meter-01","intervalSec":5,"password":"CHANGE_ME","types":["water_volume","presence"]}
]
```

Lancer avec `ANOMALY_EVERY_N=5`; vérifier les statuts en ligne, les mesures des
trois capteurs et l'alerte de température. Le simulateur écoute aussi `commands`
et publie les accusés sur `commands/ack`.

## Lancement avec Docker

Construisez l'image depuis la racine du dépôt :

```sh
docker build -f simulator/Dockerfile -t iot-simulator .
```

Placez les variables dans un fichier local non versionné, par exemple
`simulator/.env` (avec `MQTT_HOST=mosquitto` si le conteneur rejoint le réseau
Docker du broker). Puis lancez-le sur le même réseau Docker que Mosquitto :

```sh
docker run --rm --network iot-cloud-manager_default --env-file simulator/.env iot-simulator
```

Adaptez le nom du réseau au nom du projet Compose de votre environnement. Ne
placez aucun vrai mot de passe dans un exemple, une commande enregistrée ou Git.

## Tests

```sh
python -m pip install -r simulator/requirements-dev.txt
python -m pytest simulator/test_simulateur.py
```

## Scénarios de panne

### Capteur silencieux (`silentAfter`, test T7)

L'option `silentAfter` simule un capteur bloqué : après N mesures, il reste
connecté au broker mais n'envoie plus ni télémétrie ni statut, et ne publie pas
`offline`. Le backend doit alors passer le capteur hors ligne après
`3 × intervalSec`.

```json
[{"deviceId":"sensor-room-01","intervalSec":5,"password":"CHANGE_ME","silentAfter":5}]
```

Résultat attendu : 5 mesures visibles, puis le capteur passe `OFFLINE` environ
15 secondes plus tard (le planificateur du backend vérifie toutes les 10 secondes).

### Arrêt brutal (Last Will, test T6)

```bash
docker kill iot-simulator   # adapter au nom réel du conteneur (docker compose ps)
```

Mosquitto publie le message « testament » : les capteurs passent `OFFLINE` sans
attendre `3 × intervalSec`.

### Charge : 10 capteurs à 5 secondes (NF7)

Créer `sensor-load-01` à `sensor-load-10` dans l'application (un mot de passe
MQTT chacun, jamais versionné), puis :

```bash
export SIMULATOR_SENSORS=$(python3 - <<'PY'
import json
print(json.dumps([
    {"deviceId": f"sensor-load-{i:02d}", "intervalSec": 5, "password": "CHANGE_ME"}
    for i in range(1, 11)
]))
PY
)
```

Remplacer `CHANGE_ME` par les vrais mots de passe. Débit attendu : 10 capteurs
× 12 messages par minute = 120 mesures par minute. Vérifier dans Grafana que
`mqtt_messages_accepted_total` suit ce débit et que les rejets restent à zéro.
