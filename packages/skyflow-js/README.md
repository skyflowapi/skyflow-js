# skyflow-js
Skyflow's JavaScript SDK can be used to securely collect, tokenize, and reveal sensitive data in the browser without exposing your front-end infrastructure to sensitive data.

---

[![CI](https://img.shields.io/static/v1?label=CI&message=passing&color=green?style=plastic&logo=github)](https://github.com/skyflowapi/skyflow-js/actions)
[![GitHub release](https://img.shields.io/github/v/release/skyflowapi/skyflow-js.svg)](https://www.npmjs.com/package/skyflow-js)
[![License](https://img.shields.io/github/license/skyflowapi/skyflow-js)](https://github.com/skyflowapi/skyflow-js/blob/main/LICENSE)

## Browsers support

| <img src="https://raw.githubusercontent.com/alrra/browser-logos/master/src/edge/edge_48x48.png" alt="IE / Edge" width="34px" height="34px" /><br/> IE / Edge | <img src="https://raw.githubusercontent.com/alrra/browser-logos/master/src/firefox/firefox_48x48.png" alt="Firefox" width="34px" height="34px" /><br/>Firefox | <img src="https://raw.githubusercontent.com/alrra/browser-logos/master/src/chrome/chrome_48x48.png" alt="Chrome" width="34px" height="34px" /><br/>Chrome | <img src="https://raw.githubusercontent.com/alrra/browser-logos/master/src/safari/safari_48x48.png" alt="Safari" width="34px" height="34px" /><br/>Safari
|--------------------------------------------------------------------------------------------------------------------------------------------------------------| --------- | --------- |-------------------------------------------------------------------------------------------------------------------------------------------------------|
# Table of Contents
- [**Including Skyflow.js**](#including-skyflowjs) 
- [**Initializing Skyflow.js**](#initializing-skyflowjs)
- [**Securely collecting data client-side**](#securely-collecting-data-client-side)
- [**Securely collecting data client-side using Composable Elements**](#securely-collecting-data-client-side-using-composable-elements)
- [**Securely revealing data client-side**](#securely-revealing-data-client-side)
- [**Securely deleting data client-side**](#securely-deleting-data-client-side)
- [**Set Custom Network messages on container**](#set-custom-network-messages-on-container)
---

# Including Skyflow.js
Using script tag

```html
<script src="https://js.skyflow.com/v2/index.js"></script>
```


Using npm

```
npm install skyflow-js
```

---

# Initializing Skyflow.js
Use the `init()` method to initialize a Skyflow client as shown below. 
```javascript
import Skyflow from 'skyflow-js' // If using script tag, this line is not required.

const skyflowClient = Skyflow.init({
  vaultID: 'string',          // Id of the vault that the client should connect to.
  vaultURL: 'string',         // URL of the vault that the client should connect to.
  getBearerToken: helperFunc, // Helper function that retrieves a Skyflow bearer token from your backend.
  options: {
    logLevel: Skyflow.LogLevel, // Optional, if not specified default is ERROR. 
    env: Skyflow.Env            // Optional, if not specified default is PROD. 
  }
});
```
For the `getBearerToken` parameter, pass in a helper function that retrieves a Skyflow bearer token from your backend. This function will be invoked when the SDK needs to insert or retrieve data from the vault. A sample implementation is shown below: 

For example, if the response of the consumer tokenAPI is in the below format

```
{
  "accessToken": string,
  "tokenType": string
}

```
then, your getBearerToken Implementation should be as below

```javascript
const getBearerToken = () => {
  return new Promise((resolve, reject) => {
    const Http = new XMLHttpRequest();

    Http.onreadystatechange = () => {
      if (Http.readyState === 4) {
        if (Http.status === 200) {
          const response = JSON.parse(Http.responseText);
          resolve(response.accessToken);
        } else {
          reject('Error occured');
        }
      }
    };

    Http.onerror = error => {
      reject('Error occured');
    };

    const url = 'https://api.acmecorp.com/skyflowToken';
    Http.open('GET', url);
    Http.send();
  });
};

```
For `logLevel` parameter, there are 4 accepted values in Skyflow.LogLevel

- `DEBUG`
    
  When `Skyflow.LogLevel.DEBUG` is passed, all level of logs will be printed(DEBUG, INFO, WARN, ERROR).

- `INFO`

  When `Skyflow.LogLevel.INFO` is passed, INFO logs for every event that has occurred during the SDK flow execution will be printed along with WARN and ERROR logs.


- `WARN`

  When `Skyflow.LogLevel.WARN` is passed, WARN and ERROR logs will be printed.

- `ERROR`

  When `Skyflow.LogLevel.ERROR` is passed, only ERROR logs will be printed.

`Note`:
  - The ranking of logging levels is as follows :  DEBUG < INFO < WARN < ERROR
  - since `logLevel` is optional, by default the logLevel will be  `ERROR`.



For `env` parameter, there are 2 accepted values in Skyflow.Env

- `PROD`
- `DEV`

  In [Event Listeners](#event-listener-on-collect-elements), actual value of element can only be accessed inside the handler when the `env` is set to `DEV`.

`Note`:
  - since `env` is optional, by default the env will be  `PROD`.
  - Use `env` option with caution, make sure the env is set to `PROD` when using `skyflow-js` in production. 

---

# Securely collecting data client-side
- [**Insert data into the vault**](#insert-data-into-the-vault)
- [**Using Skyflow Elements to collect data**](#using-skyflow-elements-to-collect-data)
- [**Using Skyflow Elements to update data**](#using-skyflow-elements-to-update-data)
- [**Bin lookup**](#bin-lookup)
- [**Using validations on Collect Elements**](#validations)
- [**Event Listener on Collect Elements**](#event-listener-on-collect-elements)
- [**UI Error for Collect Elements**](#ui-error-for-collect-elements)
- [**Set and Clear value for Collect Elements (DEV ENV ONLY)**](#set-and-clear-value-for-collect-elements-dev-env-only)
- [**Update Collect Elements**](#update-collect-elements) 
- [**Using Skyflow File Element to upload a file**](#using-skyflow-file-element-to-upload-a-file)

## Insert data into the vault

To insert data into the vault, use the `insert(records, options?)` method of the Skyflow client. The `records` parameter takes a JSON object of the records to insert into the below format. The `options` parameter takes an object of optional parameters for the insertion. The `insert` method also supports upsert operations.

```javascript
const records = {
  records: [
    {
      table: 'string',          // Table into which record should be inserted.
      fields: {
        column1: 'value',      // Column names should match vault column names.
        //...additional fields here
      },
    },
    // ...additional records here.
  ],
};

const options = {
  tokens: true,               // Indicates whether or not tokens should be returned for the inserted data. Defaults to 'true'  
  upsert: [                   // Upsert operations support in the vault
      {
        table: 'string',      // Table name
        column: 'value',      // Unique column in the table
      }
    ]
}

skyflowClient.insert(records, options);
```

**Note:** When an upsert updates an existing row, the response contains tokens only for the columns you sent. If you need tokens for other columns of that row, send all the columns you need in the upsert, or fetch the tokens from your backend with a service account that has the required permissions.

An [example](https://github.com/skyflowapi/skyflow-js/blob/main/packages/skyflow-js/samples/using-script-tag/pure-js.html) of an insert call: 
```javascript
skyflowClient.insert({
  records: [
    {
      table: 'cards',
      fields: {
        cardNumber: '41111111111',
        cvv: '123',
      },
    },
  ],
});
```

The sample response:
```javascript
{
  "records": [
    {
     "table": "cards",
     "fields":{
        "skyflow_id": "431eaa6c-5c15-4513-aa15-29f50babe882",
        "cardNumber": "f3907186-e7e2-466f-91e5-48e12c2bcbc1",
        "cvv": "1989cb56-63da-4482-a2df-1f74cd0dd1a5"
      }
    }
  ]
}
```

## Update data in the vault

To update data in the vault by skyflowID, use the `update(request, options?)` method of the Skyflow client. The request object is a JSON object describing the data to update, including the `table`, `fields`, and the `skyflowID` of the record to update. The options parameter takes an object of optional parameters for the update and includes an option to return tokenized data for the updated fields. 

```javascript
const updateRecord = {
  table: 'string',       // Table in which record should be updated.
  fields: {
    column1: 'value',   // Fields to update. Column names should match vault column names.
    //...additional fields here
  },
  skyflowID: 'string', // The skyflow_id of the record to update.
};

const options = {
  tokens: true,        // Indicates whether or not tokens should be returned for the updated data. Defaults to 'true'
};

skyflowClient.update(updateRecord, options);
```

An [example](https://github.com/skyflowapi/skyflow-js/blob/main/packages/skyflow-js/samples/using-script-tag/pure-update.html) of update call: 
```javascript
skyflowClient.update({
  table: 'cards',
  fields: {
    cardNumber: '41111111111',
    cvv: '123',
  },
  skyflowID: '43127a6c-5c15-4513-aa15-29f50bb37182'
});
```

The sample response:

```javascript
{
  "updatedField": {
    "skyflowID": "43127a6c-5c15-4513-aa15-29f50bb37182",
    "cardNumber": "f390186-e7e2-466f-91e5-48e12c2bcbc1",
    "cvv": "1989cb56-63da-4482-a2df-1f74cd0d1a5"
  }
}
```

**Note**:
- The `skyflowID` field is required and should be the Skyflow ID of the record you want to update.
- If tokens is set to true, the response will include tokens for the updated fields.

## Using Skyflow Elements to collect data

**Skyflow Elements** provide developers with pre-built form elements to securely collect sensitive data client-side. These elements are hosted by Skyflow and injected into your web page as iFrames. This reduces your PCI compliance scope by not exposing your front-end application to sensitive data. Follow the steps below to securely collect data with Skyflow Elements on your web page. 

### Step 1: Create a container

First create a container for the form elements using the `container(Skyflow.ContainerType)` method of the Skyflow client as show below:

```javascript
const container = skyflowClient.container(Skyflow.ContainerType.COLLECT)
```

### Step 2: Create a collect Element

A Skyflow collect Element is defined as shown below: 

```javascript
const collectElement = {
  table: 'string',             // Required, the table this data belongs to.
  column: 'string',            // Required, the column into which this data should be inserted.
  type: Skyflow.ElementType,   // Skyflow.ElementType enum.
  inputStyles: {},             // Optional, styles that should be applied to the form element.
  labelStyles: {},             // Optional, styles that will be applied to the label of the collect element.
  errorTextStyles: {},         // Optional, styles that will be applied to the errorText of the collect element.
  label: 'string',             // Optional, label for the form element.
  placeholder: 'string',       // Optional, placeholder for the form element.
  altText: 'string',           // (DEPRECATED) string that acts as an initial value for the collect element.
  validations: [],             // Optional, array of validation rules.
}
```
The `table` and `column` fields indicate which table and column in the vault the Element corresponds to. 

**Note**: 
-  Use dot delimited strings to specify columns nested inside JSON fields (e.g. `address.street.line1`)

The `inputStyles` field accepts a style object which consists of CSS properties that should be applied to the form element in the following states:
* `base`: all variants inherit from these styles
* `complete`: applied when the Element has valid input
* `empty`: applied when the Element has no input
* `focus`: applied when the Element has focus
* `invalid`: applied when the Element has invalid input
* `cardIcon`: applied to the card type icon in CARD_NUMBER Element
* `copyIcon`: applied to copy icon in Elements when enableCopy option is true
* `global`: used for global styles like font-family.

Styles are specified with [JSS](https://cssinjs.org/?v=v10.7.1). 

An example of a inputStyles object:
```javascript
inputStyles: {
  base: {
    border: '1px solid #eae8ee',
    padding: '10px 16px',
    borderRadius: '4px',
    color: '#1d1d1d',
    '&:hover': {    // Hover styles.
        borderColor: 'green'
    },
    fontFamily: '"Roboto", sans-serif'
  },
  complete: {
    color: '#4caf50',
  },
  empty: {},
  focus: {},
  invalid: {
    color: '#f44336',
  },
  cardIcon: {
    position: 'absolute',
    left: '8px',
    bottom: 'calc(50% - 12px)',
  },
  copyIcon: {
    position: 'absolute',
    right: '8px',
  },
  global: {   
    '@import': 'url("https://fonts.googleapis.com/css2?family=Roboto&display=swap")',
  }
},
```
The states that are available for `labelStyles` are `base`, `focus`, `global` and `requiredAsterisk`.
* `requiredAsterisk`: styles applied for the Asterisk symbol in the label.

An example of a labelStyles object:

```javascript
labelStyles: {
  base: {
    fontSize: '12px',
    fontWeight: 'bold',
    fontFamily: '"Roboto", sans-serif'
  },
  focus: {
    color: '#1d1d1d',
  },
  global: {
    '@import' :'url("https://fonts.googleapis.com/css2?family=Roboto&display=swap")',
  },
  requiredAsterisk:{
    color: 'red'
  }
},
```

The state that is available for `errorTextStyles` are `base` and `global`, it shows up when there is some error in the collect element.

An example of a errorTextStyles object:

```javascript
errorTextStyles: {
  base: {
    color: '#f44336',
    fontFamily: '"Roboto", sans-serif'
  },
  global: {
    '@import': 'url("https://fonts.googleapis.com/css2?family=Roboto&display=swap")',
  }
},
```

Finally, the `type` field takes a Skyflow ElementType. Each type applies the appropriate regex and validations to the form element. There are currently 8 types:
- `CARDHOLDER_NAME`
- `CARD_NUMBER`
- `EXPIRATION_DATE`
- `EXPIRATION_MONTH`
- `EXPIRATION_YEAR`
- `CVV`
- `INPUT_FIELD`
- `PIN`
- `FILE_INPUT`
  

The `INPUT_FIELD` type is a custom UI element without any built-in validations. For information on validations, see [validations](#validations).

Along with CollectElement we can define other options which takes a object of optional parameters as described below:

```javascript
const options = {
  required: false,      // Optional, indicates whether the field is marked as required. Defaults to 'false'.
  enableCardIcon: true, // Optional, indicates whether a card icon should be enabled (only applicable for CARD_NUMBER ElementType).
  enableCopy: false,    // Optional, enables the copy icon to collect elements to copy text to clipboard. Defaults to 'false').
  format: String,       // Optional, format for the element 
  translation: {},      // Optional, indicates the allowed data type value for format. 
  cardMetadata: {},     // Optional, metadata to control card number element behavior. (only applicable for CARD_NUMBER ElementType).
  masking: true,        // Optional, indicates whether the input should be masked. Defaults to 'false'.
  maskingChar: '*',     // Optional, character used for masking input when masking is enabled. Defaults to '*'.
};
```

`required`: Indicates whether the field is marked as required or not. If not provided, it defaults to false.

`enableCardIcon` : Indicates whether the icon is visible for the CARD_NUMBER element. Defaults to true.

`enableCopy` : Indicates whether the copy icon is visible in collect and reveal elements.

`format`: A string value that indicates the format pattern applicable to the element type.
Only applicable to EXPIRATION_DATE, CARD_NUMBER, EXPIRATION_YEAR, and INPUT_FIELD elements.
  - For INPUT_FIELD elements,
    - the length of `format` determines the expected length of the user input.
    - if `translation` isn't specified, the `format` value is considered a string literal.

`translation`: An object of key value pairs, where the key is a character that appears in `format` and the value is a simple regex pattern of acceptable inputs for that character. Each key can only appear once. Only applicable for INPUT_FIELD elements.

Accepted values by element type:

| Element type    | `format`and `translation` values                                                                                                                                                           | Examples                                                                                                                                   |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------ |
| EXPIRATION_DATE | <li>`format`</li> <ul><li>`mm/yy` (default)</li><li>`mm/yyyy`</li><li>`yy/mm`</li><li>`yyyy/mm`</li></ul>                                                                                  | <ul><li>12/27</li><li>12/2027</li> <li>27/12</li> <li> 2027/12</li></ul></ul>                                                              |
| EXPIRATION_YEAR | <li>`format`</li> <ul><li>`yy` (default)</li><li>`yyyy`</li></ul>                                                                                                                          | <ul><li>27</li><li>2027</li></ul>                                                                                                          |
| CARD_NUMBER     | <li>`format`</li> <ul><li>`XXXX XXXX XXXX XXXX` (default)</li><li>`XXXX-XXXX-XXXX-XXXX`</li></ul>                                                                                          | <ul><li>1234 5678 9012 3456</li><li>1234-5678-9012-3456</li></ul>                                                                          |
| INPUT_FIELD     | <li>`format`: A string that matches the desired output, with placeholder characters of your choice.</li><li>`translation`: An object of key/value pairs. Defaults to `{"X": "[0-9]"}`</li> | With a `format` of `+91 XXXX-XX-XXXX` and a `translation` of `[ "X": "[0-9]"]`, user input of "1234121234" displays as "+91 1234-12-1234". |

`cardMetadata`: An object of metadata keys to control card number element behavior. It supports an optional key called `scheme`, which accepts an array of Skyflow accept card types based on which SDK will display card brand choice dropdown in the card number element. `Skyflow.CardType`   is an enum with all skyflow supported card schemes.

```javascript
import Skyflow from 'skyflow-js'

const cardMetadata = { 
  scheme: Skyflow.CardType [] // Optional, array of skyflow supported card types. 
}
```

<div id="supported-card-types-by-skyflowcardtype">Supported card types by Skyflow.CardType :</div>

- `VISA`
- `MASTERCARD`
- `AMEX`
- `DINERS_CLUB`
- `DISCOVER`
- `JCB`
- `MAESTRO`
- `UNIONPAY`
- `HIPERCARD`
- `CARTES_BANCAIRES`

**Collect Element Options examples for INPUT_FIELD**
Example 1
```js
const options = {
  required: true, 
  enableCardIcon: true,
  format:'+91 XXXX-XX-XXXX',
  translation: { 'X': '[0-9]' } 
}
```

User input: "1234121234"
Value displayed in INPUT_FIELD: "+91 1234-12-1234"

Example 2
```js
const options = {
  required: true, 
  enableCardIcon: true,
  format: 'AY XX-XXX-XXXX',
  translation: { 'X': '[0-9]',  'Y': '[A-Z]' } 
}
```

User input: "B1234121234"
Value displayed in INPUT_FIELD: "AB 12-341-2123"

`masking` : A boolean value for whether to mask the input of the element. When masking is enabled, user input will be replaced with a masking character.
The default masking character is `*`, but you can customize masking character using the maskingChar property.

`maskingChar`: A single character used to mask the input when masking is enabled. Defaults to `*`, but can be customized to any character of your choice.

Collect Element Options examples with masking:

Example for CVV:
```js
const options = {
  required: true,
  enableCopy: false, 
  masking: true, 
  maskingChar: '•',
}
```
User input: "1234" 
Value displayed in CVV: "••••"

Example for CARDHOLDER_NAME:
```js
const options = {
  required: true,
  enableCopy: false, 
  masking: true, 
}
```
User input: "John Doe" 
Value displayed in CARDHOLDER_NAME: "********"

Example for CARD_NUMBER:
```js
const options = {
  required: true,
  enableCopy: false, 
  masking: true, 
  maskingChar: '#'
}
```
User input: "4111 1111 1111 1111" 
Value displayed in CARD_NUMBER: "#### #### #### ####"

Example for PIN:
```js
const options = {
  required: true,
  enableCopy: false, 
  masking: true, 
  maskingChar: '&'
}
```
User input: "98364721" 
Value displayed in PIN: "&&&&&&&&"

**Note**:
- Unmasked data will be stored in  the vault.

Once the Element object and options has been defined, add it to the container using the `create(element, options)` method as shown below. The `element` param takes a Skyflow Element object and options as defined above:

```javascript
const collectElement = {
  table: 'string',             // Required, the table this data belongs to.
  column: 'string',            // Required, the column into which this data should be inserted.
  type: Skyflow.ElementType,   // Skyflow.ElementType enum.
  inputStyles: {},             // Optional, styles that should be applied to the form element.
  labelStyles: {},             // Optional, styles that will be applied to the label of the collect element.
  errorTextStyles: {},         // Optional, styles that will be applied to the errorText of the collect element.
  label: 'string',             // Optional, label for the form element.
  placeholder: 'string',       // Optional, placeholder for the form element.
  altText: 'string',           // (DEPRECATED) string that acts as an initial value for the collect element.
  validations: [],             // Optional, array of validation rules.
}

const options = {
  required: false,      // Optional, indicates whether the field is marked as required. Defaults to 'false'.
  enableCardIcon: true, // Optional, indicates whether card icon should be enabled (only applicable for CARD_NUMBER ElementType).
  enableCopy: false,    // Optional, enables the copy icon in collect and reveal elements to copy text to clipboard. Defaults to 'false').
  format: String,       // Optional, format for the element
  translation: {},      // Optional, indicates the allowed data type value for format.
};

const element = container.create(collectElement, options);
```

### Step 3: Mount Elements to the DOM

To specify where the Elements will be rendered on your page, create placeholder `<div>` elements with unique `id` tags. For instance, the form below has 4 empty divs with unique ids as placeholders for 4 Skyflow Elements. 

```html
<form>
  <div id="cardNumber"/>
  <br/>
  <div id="expireDate"/>
  <br/> 
  <div id="cvv"/>
  <br/>
  <div id="pin"/>
  <button type="submit">Submit</button>
</form>
```

Now, when the `mount(domElement)` method of the Element is called, the Element will be inserted in the specified div. For instance, the call below will insert the Element into the div with the id "#cardNumber".  

```javascript
element.mount('#cardNumber');
```
you can use the `unmount` method to reset any collect element to it's initial state.
```javascript
element.unmount();
```

### Step 4: Collect data from Elements

When the form is ready to be submitted, call the `collect(options?)` method on the container object. The `options` parameter takes a object of optional parameters as shown below: 

- `tokens`: indicates whether tokens for the collected data should be returned or not. Defaults to 'true'
- `additionalFields`: Non-PCI elements data to be inserted into the vault which should be in the `records` object format as described in the above [Insert data into vault](#insert-data-into-the-vault) section.
-  `upsert`: To support upsert operations while collecting data from Skyflow elements, pass the table and column marked as unique in the table. When an upsert updates an existing row, the response contains tokens only for the columns you sent. If you need tokens for other columns of that row, send all the columns you need in the upsert, or fetch the tokens from your backend with a service account that has the required permissions.

```javascript
const options = {
  tokens: true,                             // Optional, indicates whether tokens for the collected data should be returned. Defaults to 'true'.
  additionalFields: {
    records: [
      {
        table: 'string',                   // Table into which record should be inserted.
        fields: {
          column1: 'value',                // Column names should match vault column names.
          // ...additional fields here.
        },
      },
      // ...additional records here.
    ],
  },                                      // Optional
  upsert: [                               // Upsert operations support in the vault                                    
    {
      table: 'string',                    // Table name
      column: 'value',                    // Unique column in the table
    },
  ],                                      // Optional
};

container.collect(options);
```

### End to end example of collecting data with Skyflow Elements

**[Sample Code:](https://github.com/skyflowapi/skyflow-js/blob/main/packages/skyflow-js/samples/using-script-tag/skyflow-elements.html)**

```javascript
//Step 1
const container = skyflowClient.container(Skyflow.ContainerType.COLLECT);

//Step 2
const element = container.create({
  table: 'cards',
  column: 'cardNumber',
  inputstyles: {
    base: {
      color: '#1d1d1d',
    },
    cardIcon: {
      position: 'absolute',
      left: '8px',
      bottom: 'calc(50% - 12px)',
    },
  },
  labelStyles: {
    base: {
      fontSize: '12px',
      fontWeight: 'bold',
    },
  },
  errorTextStyles: {
    base: {
      color: '#f44336',
    },
  },
  placeholder: 'Card Number',
  label: 'card_number',
  type: Skyflow.ElementType.CARD_NUMBER,
});

// Step 3
element.mount('#cardNumber'); // Assumes there is a div with id='#cardNumber' in the webpage.

// Step 4

const nonPCIRecords = {
  records: [
    {
      table: 'cards',
      fields: {
        gender: 'MALE',
      },
    },
  ],
};

container.collect({
  tokens: true,
  additionalFields: nonPCIRecords,
});

```

**Sample Response :**
```javascript
{
  "records": [
    {
      "table": "cards",
      "fields": {
        "skyflow_id": "431eaa6c-5c15-4513-aa15-29f50babe882",
        "cardNumber": "f3907186-e7e2-466f-91e5-48e12c2bcbc1",
        "gender": "12f670af-6c7d-4837-83fb-30365fbc0b1e"
      }
    }
  ]
}
```
### Insert call example with upsert support
**Sample Code**

 ```javascript
//Step 1
const container = skyflowClient.container(Skyflow.ContainerType.COLLECT) 
 
//Step 2
const cardNumberElement = container.create({           
  table: 'cards',
  column: 'card_number',
  inputStyles: {
      base: {
        color: '#1d1d1d',
      },
      cardIcon:{
        position: 'absolute',
        left:'8px', 
        bottom:'calc(50% - 12px)'
    },
  },
  labelStyles: {
      base: {
        fontSize: '12px',
        fontWeight: 'bold'
      }
  },
  errorTextStyles: {
      base: {
        color: '#f44336'
      }
  },
  placeholder: 'Card Number',
  label: 'card_number',
  type: Skyflow.ElementType.CARD_NUMBER
})


const cvvElement = container.create({           
  table: 'cards',
  column: 'cvv',
  inputStyles: {
      base: {
        color: '#1d1d1d',
      },
      cardIcon:{
        position: 'absolute',
        left:'8px', 
        bottom:'calc(50% - 12px)'
    },
  },
  labelStyles: {
      base: {
        fontSize: '12px',
        fontWeight: 'bold'
      }
  },
  errorTextStyles: {
      base: {
        color: '#f44336'
      }
  },
  placeholder: 'CVV',
  label: 'cvv',
  type: Skyflow.ElementType.CVV
})

// Step 3
cardNumberElement.mount('#cardNumber')  //Assumes there is a div with id='#cardNumber' in the webpage.
cvvElement.mount('#cvv'); //Assumes there is a div with id='#cvv' in the webpage.
 
// Step 4
 container.collect({
  tokens: true,
  upsert: [
    {
      table: 'cards', 
      column: 'card_number', 
    }
  ]
})
 ```
 **Sample Response :**

The response contains tokens for the columns sent in the request, whether the upsert inserts a new record or updates an existing one.
```javascript
{
  "records": [
    {
      "table": "cards",
      "fields": {
        "skyflow_id": "431eaa6c-5c15-4513-aa15-29f50babe882",
        "card_number": "f3907186-e7e2-466f-91e5-48e12c2bcbc1",
        "cvv": "1989cb56-63da-4482-a2df-1f74cd0dd1a5"
      }
    }
  ]
}
```

## BIN Lookup

Skyflow supports BIN (Bank Identification Number) lookup to help identify co-badged cards and enable card network selection.

**What is BIN Lookup?**
A Bank Identification Number (BIN) represents the first 8 digits of a card number and identifies the issuing bank, card scheme, and country.
For co-badged cards, merchants are required to offer consumers a choice of which network to process the payment through.
You can use Skyflow’s BIN Lookup API to detect such cards and provide the appropriate options to users.

### Example: Calling the BIN Lookup API
```javascript
// Function to call Skyflow's BIN Lookup API
const binLookup = (bin) => {
  const myHeaders = new Headers();
  myHeaders.append("X-skyflow-authorization", "<BEARER_TOKEN>"); // TODO: replace bearer token
  myHeaders.append("Content-Type", "application/json");

  const raw = JSON.stringify({
    "BIN": bin
  });

  const requestOptions = {
    method: "POST",
    headers: myHeaders,
    body: raw,
    redirect: "follow"
  };

  // TODO: replace <VAULT_URL> with your Skyflow vault URL
  return fetch(`${VAULT_URL}/v1/card_lookup`, requestOptions);
};
```

**Sample Response :**
```javascript
{
  "cards_data": [
    {
      "BIN": "54284800",
      "issuer_name": "CREDIT MUTUEL ARKEA",
      "country_code": "FR",
      "currency": "",
      "card_type": "Credit",
      "card_category": "",
      "card_scheme": "CARTES BANCAIRES"
    },
    {
      "BIN": "54284800",
      "issuer_name": "Credit Mutuel Arkea",
      "country_code": "FR",
      "currency": "",
      "card_type": "Credit",
      "card_category": "Mastercard Standard",
      "card_scheme": "MASTERCARD"
    }
  ]
}
```

### Updating the Card Element with Network Schemes
```javascript
const options = {
  required: false,      // Optional, indicates whether the field is marked as required. Defaults to 'false'.
  enableCardIcon: true, // Optional, indicates whether a card icon should be enabled (only applicable for CARD_NUMBER ElementType).
  enableCopy: false,    // Optional, enables the copy icon to collect elements to copy text to clipboard. Defaults to 'false').
  format: String,       // Optional, format for the element 
  translation: {},      // Optional, indicates the allowed data type value for format. 
  cardMetadata: {},     // Optional, metadata to control card number element behavior. (only applicable for CARD_NUMBER ElementType).
  masking: true,        // Optional, indicates whether the input should be masked. Defaults to 'false'.
  maskingChar: '*',     // Optional, character used for masking input when masking is enabled. Defaults to '*'.
};
```

`cardMetadata`: An object of metadata keys to control card number element behavior. It supports an optional key called `scheme`, which accepts an array of Skyflow accept card types based on which SDK will display card brand choice dropdown in the card number element. `Skyflow.CardType`   is an enum with all skyflow supported card schemes.

```javascript
import Skyflow from 'skyflow-js'

const cardMetadata = { 
  scheme: Skyflow.CardType [] // Optional, array of skyflow supported card types. 
}
```

- By default, SDK will populate its own auto-detected card scheme.

### Samples

- [Card brand choice](https://github.com/skyflowapi/skyflow-js/blob/main/packages/skyflow-js/samples/using-script-tag/card-brand-choice.html):
This sample illustrates how to use Bin Lookup API and display the available card schemes.

## Using Skyflow Elements to update data

You can update the data in a vault with Skyflow Elements. Use the following steps to securely update data. 

### Step 1: Create a container
Create a container for the form elements using the `container(Skyflow.ContainerType)` method of the Skyflow client:

```javascript
const container = skyflowClient.container(Skyflow.ContainerType.COLLECT)
```

### Step 2: Create a collect Element 
Create a collect element. Collect Elements are defined as follows:

```javascript
const collectElement = {
 table: "string",             // Required, the table this data belongs to.
 column: "string",            // Required, the column into which this data should be updated.
 type: Skyflow.ElementType,   // Skyflow.ElementType enum.
 inputStyles: {},             // Optional, styles that should be applied to the form element.
 labelStyles: {},             // Optional, styles that will be applied to the label of the collect element.
 errorTextStyles: {},         // Optional, styles that will be applied to the errorText of the collect element.
 label: "string",             // Optional, label for the form element.
 placeholder: "string",       // Optional, placeholder for the form element.
 altText: "string",           // (DEPRECATED) string that acts as an initial value for the collect element.
 validations: [],             // Optional, array of validation rules.
 skyflowID: "string",         // The skyflow_id of the record to be updated.
};
const options = {
 required: false,             // Optional, indicates whether the field is marked as required. Defaults to 'false'.
 enableCardIcon: true,        // Optional, indicates whether  the element needs a card icon (only applicable for CARD_NUMBER ElementType).
 enableCopy: false,           // Optional, enables the copy icon in collect and reveal elements to copy text to clipboard. Defaults to 'false').
 format: String,              // Optional, format for the element
 translation: {},             // Optional, indicates the allowed data type value for format.
};
const element = container.create(collectElement, options);
```
The `table` and `column` fields indicate which table and column the Element corresponds to.

`skyflowID` indicates the record that you want to update.

**Notes:** 
- Use dot-delimited strings to specify columns nested inside JSON fields (for example, `address.street.line1`)

### Step 3: Mount Elements to the DOM 
To specify where the Elements are rendered on your page, create placeholder `<div>` elements with unique `id` tags. For instance, the form below has three empty elements with unique IDs as placeholders for three Skyflow Elements.
```html
<form>
 <div id="cardNumber" />
 <br/>
 <div id="expireDate" />
 <br/>
 <div id="cvv" />
 <br/>
 <button type="submit">Submit</button>
</form>
```
Now, when you call the `mount(domElement)` method, the Elements is inserted in the specified divs. For instance, the call below inserts the Element into the div with the id "#cardNumber".
```javascript
element.mount('#cardNumber');
```
Use the `unmount` method to reset a Collect Element to its initial state.
```javascript
element.unmount();
```


### Step 4: Update data from Elements 
When the form is ready to submit, call the `collect(options?)` method on the container object. The `options` parameter takes a object of optional parameters as shown below:
- `tokens`: indicates whether tokens for the collected data should be returned or not. Defaults to 'true'
- `additionalFields`: Non-PCI elements data to update or insert into the vault which should be in the records object format.
- `upsert`: To support upsert operations while collecting data from Skyflow elements, pass the table and column marked as unique in the table. When an upsert updates an existing row, the response contains tokens only for the columns you sent. If you need tokens for other columns of that row, send all the columns you need in the upsert, or fetch the tokens from your backend with a service account that has the required permissions.

```javascript
const options = {
 tokens: true,                   // Optional, indicates whether tokens for the collected data should be returned. Defaults to 'true'.
 additionalFields: {
   records: [
     {
       table: "string",          // Table into which record should be updated.
       fields: {
         column1: "value",       // Column names should match vault column names.
         skyflowID: "value",     // The skyflow_id of the record to be updated.
        // ...additional fields here.
       },
     },
     // ...additional records here.
   ],
 },// Optional
 upsert: [                       // Upsert operations support in the vault
   {
     table: "string",            // Table name
     column: "value",            // Unique column in the table
   },
 ], // Optional
};
container.collect(options);
```
**Note:** `skyflowID` is required if you want to update the data. If `skyflowID` isn't specified, the `collect(options?)` method creates a new record in the vault.

### End to end example of updating data with Skyflow Elements

**Sample Code:**

```javascript
//Step 1
const container = skyflowClient.container(Skyflow.ContainerType.COLLECT);

//Step 2
const cardNumberElement = container.create({
 table: 'cards',
 column: 'cardNumber',
 inputStyles: {
   base: {
     color: '#1d1d1d',
   },
   cardIcon: {
     position: 'absolute',
     left: '8px',
     bottom: 'calc(50% - 12px)',
   },
 },
 labelStyles: {
   base: {
     fontSize: '12px',
     fontWeight: 'bold',
   },
 },
 errorTextStyles: {
   base: {
     color: '#f44336',
   },
 },
 placeholder: 'Card Number',
 label: 'Card Number',
 type: Skyflow.ElementType.CARD_NUMBER,
 skyflowID:  '431eaa6c-5c15-4513-aa15-29f50babe882',
});
const cardHolderNameElement = container.create({
 table: 'cards',
 column: 'first_name',
 inputStyles: {
   base: {
     color: '#1d1d1d',
   },
   cardIcon: {
     position: 'absolute',
     left: '8px',
     bottom: 'calc(50% - 12px)',
   },
 },
 labelStyles: {
   base: {
     fontSize: '12px',
     fontWeight: 'bold',
   },
 },
 errorTextStyles: {
   base: {
     color: '#f44336',
   },
 },
 placeholder: 'Card Holder Name',
 label: 'Card Holder Name',
 type: Skyflow.ElementType.CARDHOLDER_NAME,
 skyflowID:  '431eaa6c-5c15-4513-aa15-29f50babe882',
});

// Step 3
cardNumberElement.mount('#cardNumber');          // Assumes there is a div with id='#cardNumber' in the webpage.
cardHolderNameElement.mount('#cardHolderName');  // Assumes there is a div with id='#cardHolderName' in the webpage.

// Step 4
const nonPCIRecords = {
 records: [
   {
     table: 'cards',
     fields: {
       gender: 'MALE',
       skyflowID:  '431eaa6c-5c15-4513-aa15-29f50babe882',
     },
   },
 ],
};

container.collect({
 tokens: true,
 additionalFields: nonPCIRecords,
});
```
**Sample Response :**
```javascript
{
 "records": [
   {
     "table": "cards",
     "fields": {
       "skyflow_id": "431eaa6c-5c15-4513-aa15-29f50babe882",
       "cardNumber": "f3907186-e7e2-466f-91e5-48e12c2bcbc1",
       "first_name": "<TOKEN_3>",
       "gender": "12f670af-6c7d-4837-83fb-30365fbc0b1e"
     }
   }
 ]
}
```

### Validations

Skyflow-JS provides two types of validations on Collect Elements

#### 1. Default Validations:
Every Collect Element except of type `INPUT_FIELD` has a set of default validations listed below:
- `CARD_NUMBER`: Card number validation with checkSum algorithm(Luhn algorithm).
Available card lengths for defined card types are [12, 13, 14, 15, 16, 17, 18, 19]. 
A valid 16 digit card number will be in the format - `XXXX XXXX XXXX XXXX`
- `CARD_HOLDER_NAME`: Name should be 2 or more symbols, valid characters should match pattern -  `^([a-zA-Z\\ \\,\\.\\-\\']{2,})$`
- `CVV`: Card CVV can have 3-4 digits
- `EXPIRATION_DATE`: Any date starting from current month. By default valid expiration date should be in short year format - `MM/YY`
- `PIN`: Can have 4-12 digits

#### 2. Custom Validations:
Custom validations can be added to any element which will be checked after the default validations have passed. The following Custom validation rules are currently supported:
- `REGEX_MATCH_RULE`: You can use this rule to specify any Regular Expression to be matched with the input field value

```javascript
const regexMatchRule = {
  type: Skyflow.ValidationRuleType.REGEX_MATCH_RULE,
  params: {
    regex: RegExp,
    error: string // Optional, default error is 'VALIDATION FAILED'.
  }
}
```

- `LENGTH_MATCH_RULE`: You can use this rule to set the minimum and maximum permissible length of the input field value

```javascript
const lengthMatchRule = {
  type: Skyflow.ValidationRuleType.LENGTH_MATCH_RULE,
  params: {
    min : number, // Optional.
    max : number, // Optional.
    error: string // Optional, default error is 'VALIDATION FAILED'.
  }
}
```

- `ELEMENT_VALUE_MATCH_RULE`: You can use this rule to match the value of one element with another element

```javascript
const elementValueMatchRule = {
  type: Skyflow.ValidationRuleType.ELEMENT_VALUE_MATCH_RULE,
  params: {
    element: CollectElement,
    error: string // Optional, default error is 'VALIDATION FAILED'.
  }
}
```

The Sample [code snippet](https://github.com/skyflowapi/skyflow-js/blob/main/packages/skyflow-js/samples/using-script-tag/custom-validations.html) for using custom validations:

```javascript
/*
  A simple example that illustrates custom validations.
  Adding REGEX_MATCH_RULE , LENGTH_MATCH_RULE to collect element.
*/

// This rule allows 1 or more alphabets.
const alphabetsOnlyRegexRule = {
  type: Skyflow.ValidationRuleType.REGEX_MATCH_RULE,
  params: {
    regex: /^[A-Za-z]+$/,
    error: 'Only alphabets are allowed',
  },
};

// This rule allows input length between 4 and 6 characters.
const lengthRule = {
  type: Skyflow.ValidationRuleType.LENGTH_MATCH_RULE,
  params: {
    min: 4,
    max: 6,
    error: 'Must be between 4 and 6 alphabets',
  },
};

const cardHolderNameElement = collectContainer.create({
  table: 'pii_fields',
  column: 'first_name',
  ...collectStylesOptions,
  label: 'Card Holder Name',
  placeholder: 'cardholder name',
  type: Skyflow.ElementType.INPUT_FIELD,
  validations: [alphabetsOnlyRegexRule, lengthRule],
});

/*
  Reset PIN - A simple example that illustrates custom validations.
  The below code shows an example of ELEMENT_VALUE_MATCH_RULE
*/

// For the PIN element
const pinElement = collectContainer.create({
  label: 'PIN',
  placeholder: '****',
  type: Skyflow.ElementType.PIN,
});

// This rule allows to match the value with pinElement.
const elementMatchRule = {
  type: Skyflow.ValidationRuleType.ELEMENT_VALUE_MATCH_RULE,
  params: {
    element: pinElement,
    error: 'PIN does not match',
  },
};

const confirmPinElement = collectContainer.create({
  label: 'Confirm PIN',
  placeholder: '****',
  type: Skyflow.ElementType.PIN,
  validations: [elementMatchRule],
});

// Mount elements on screen - errors will be shown if any of the validaitons fail.
pinElement.mount('#collectPIN');
confirmPinElement.mount('#collectConfirmPIN');

```
### Event Listener on Collect Elements


Helps to communicate with Skyflow elements / iframes by listening to an event

```javascript
element.on(Skyflow.EventName,handler:function)
```

There are 4 events in `Skyflow.EventName`
- `CHANGE`  
  Change event is triggered when the Element's value changes.

- `READY`   
   Ready event is triggered when the Element is fully rendered

- `FOCUS`   
 Focus event is triggered when the Element gains focus

- `BLUR`    
  Blur event is triggered when the Element loses focus.

The handler ```function(state) => void```   is a callback function you provide, that will be called when the event is fired with the state object as shown below. 

```javascript
state : {
  elementType: Skyflow.ElementType
  isEmpty: boolean 
  isFocused: boolean
  isValid: boolean
  value: string
  selectedCardScheme: Skyflow.CardType  // only for CARD_NUMBER element type
}
```

**Note:**
- values of SkyflowElements will be returned in element state object only when `env` is  `DEV`,  else it is empty string i.e, '', but in case of CARD_NUMBER type element when the `env` is `PROD` for all the card types except AMEX, it will return first eight digits, for AMEX it will return first six digits and rest all digits in masked format.
- `selectedCardScheme` will exist for `CARD_NUMBER` element state and the value of <a href="#supported-card-types-by-skyflowcardtype">Skyflow.CardType</a> will be only populated when cardbrand choice selection is triggered otherwise, it will always be an empty string.

##### Sample [code snippet](https://github.com/skyflowapi/skyflow-js/blob/main/packages/skyflow-js/samples/using-script-tag/collect-element-listeners.html) for using listeners 
```javascript
// Create Skyflow client.
const skyflowClient = Skyflow.init({
  vaultID: '<VAULT_ID>',
  vaultURL: '<VAULT_URL>',
  getBearerToken: () => {},
  options: {
    env: Skyflow.Env.DEV,
  },
});

const container = skyflowClient.container(Skyflow.ContainerType.COLLECT);

const cardHolderName = container.create({
  table: 'pii_fields',
  column: 'first_name',
  type: Skyflow.ElementType.CARDHOLDER_NAME,
});
const cardNumber = container.create({
  table: 'pii_fields',
  column: 'primary_card.card_number',
  type: Skyflow.ElementType.CARD_NUMBER,
});

cardNumber.mount('#cardNumberContainer');
cardHolderName.mount('#cardHolderNameContainer');

// Subscribing to CHANGE event, which gets triggered when element changes.
cardHolderName.on(Skyflow.EventName.CHANGE, state => {
  // Your implementation when Change event occurs.
  console.log(state);
});

// Subscribing to CHANGE event, which gets triggered when element changes.
cardNumber.on(Skyflow.EventName.CHANGE, state => {
  // Your implementation when Change event occurs.
  console.log(state);
});

```
##### Sample Element state object when `env` is `DEV`

```javascript
{
  elementType: 'CARDHOLDER_NAME',
  isEmpty: false,
  isFocused: true,
  isValid: false,
  value: 'John',
};
{
  elementType: 'CARD_NUMBER',
  isEmpty: false,
  isFocused: true,
  isValid: false,
  value: '4111-1111-1111-1111',
};
```
##### Sample Element state object when `env` is `PROD`

```javascript
{
  elementType: 'CARDHOLDER_NAME',
  isEmpty: false,
  isFocused: true,
  isValid: false,
  value: '',
};
{
  elementType: 'CARD_NUMBER',
  isEmpty: false,
  isFocused: true,
  isValid: false,
  value: '4111-1111-XXXX-XXXX',
};

```

### UI Error for Collect Elements

Helps to display custom error messages on the Skyflow Elements through the methods `setError` and `resetError` on the elements.

`setError(error: string)` method is used to set the error text for the element, when this method is triggered, all the current errors present on the element will be overridden with the custom error message passed. This error will be displayed on the element until `resetError()` is triggered on the same element.

`resetError()` method is used to clear the custom error message that is set using `setError`.

##### Sample code snippet for setError and resetError

```javascript
const container = skyflowClient.container(Skyflow.ContainerType.COLLECT);

const cardNumber = container.create({
  table: 'pii_fields',
  column: 'primary_card.card_number',
  type: Skyflow.ElementType.CARD_NUMBER,
});

// Set custom error.
cardNumber.setError('custom error');

// Reset custom error.
cardNumber.resetError();
```

### Override default error Messages

You can override the default error messages with custom ones by using `setErrorOverride`. This is especially useful to override default error messages in non-English languages.

`setErrorOverride(message: string)`

`setErrorOverride` overrides the default error message. When the value is invalid, the error resets automatically when the value becomes valid.

##### Sample code snippet for setErrorOverride

```javascript
const container = skyflowClient.container(Skyflow.ContainerType.COLLECT);

const cardNumber = container.create({
  table: 'pii_fields',
  column: 'primary_card.card_number',
  type: Skyflow.ElementType.CARD_NUMBER,
});

// override default error.
cardHolderNameElement.on(Skyflow.EventName.BLUR, state=>{
  if(state.isEmpty) {
    //can override the message when the field is required and empty
    cardHolderNameElement.setErrorOverride('custom error for required'); 
  } else if(!state.isValid) {
    //can override the message when the input is invalid
    cardHolderName.setErrorOverride('custom error for invalid');
  }
});
```

##### Difference between setError and setErrorOverride:

- `setError` sets the error state on the collect element, regardless of the element's state and value (valid or invalid). Once you call `setError`, the element remains in the error state until you call `resetError`. Use `setError` to set the error state on collect element based on server-side validations.

- `setErrorOverride` overrides the default error message. The error message resets automatically once the value becomes valid. Use `setErrorOverride` to change the default error message for a collect element.

**Note**:
- `setErrorOverride` can only override default error messages.
- `setErrorOverride` can only be used in BLUR event listener as shown in the earlier example.


### Set and Clear value for Collect Elements (DEV ENV ONLY)

`setValue(value: string)` method is used to set the value of the element. This method will override any previous value present in the element.

`clearValue()` method is used to reset the value of the element.

`Note:` This methods are only available in DEV env for testing/developmental purposes and MUST NOT be used in PROD env.

##### Sample code snippet for setValue and clearValue

```javascript
const container = skyflowClient.container(Skyflow.ContainerType.COLLECT);

const cardNumber = container.create({
  table: 'pii_fields',
  column: 'primary_card.card_number',
  type: Skyflow.ElementType.CARD_NUMBER,
});

// Set a value programatically.
cardNumber.setValue('4111111111111111');

// Clear the value.
cardNumber.clearValue();

```

### Update Collect Elements

You can update collect element properties with the `update` interface.

The `update` interface takes the below object:

```javascript
const updateElement = {
  table: 'string',       // Optional. The table this data belongs to.
  column: 'string',      // Optional. The column this data belongs to.
  inputStyles: {},       // Optional. Styles applied to the form element.
  labelStyles: {},       // Optional. Styles for the label of the element.
  errorTextStyles: {},   // Optional. Styles for the errorText of element.
  label: 'string',       // Optional. Label for the form element.
  placeholder: 'string', // Optional. Placeholder for the form element.
  validations: [],       // Optional. Array of validation rules.
  skyflowID: 'string'    // Optional. SkyflowID of the record.
};
```

Only include the properties that you want to update for the specified collect element. 

Properties your provided when you created the element remain the same until you explicitly update them.

`Note`: You can't update the `type` property of an element.

### End to end example
```javascript
// Create a collect container. 
const collectContainer = skyflowClient.container(Skyflow.ContainerType.COLLECT);

const stylesOptions = {
  inputStyles: {
    base: {
      fontFamily: 'Inter',
      fontStyle: 'normal',
      fontWeight: 400,
      fontSize: '14px',
      lineHeight: '21px',
      width: '294px',
    },
  },
  labelStyles: {},
  errorTextStyles: {
    base: {},
  },
};

// Create collect elements
const cardHolderNameElement = collectContainer.create({
  table: 'pii_fields',
  column: 'first_name',
  ...stylesOptions,
  placeholder: 'Cardholder Name',
  type: Skyflow.ElementType.CARDHOLDER_NAME,
});

const cardNumberElement = collectContainer.create({
  table: 'pii_fields',
  column: 'card_number',
  ...stylesOptions,
  placeholder: 'Card Number',
  type: Skyflow.ElementType.CARD_NUMBER,
});

const cvvElement = collectContainer.create({
  table: 'pii_fields',
  column: 'cvv',
  ...stylesOptions,
  placeholder: 'CVV',
  type: Skyflow.ElementType.CVV,
});

// Mount the collect elements.
cardHolderNameElement.mount('#cardHolderNameElement'); // Assumes there is a div with id='#cardHolderNameElement' in the webpage.
cardNumberElement.mount('#cardNumberElement'); // Assumes there is a div with id='#cardNumberElement' in the webpage.
cvvElement.mount('#cvvElement'); // Assumes there is a div with id='#cvvElement' in the webpage.

// ...

// Update validations property on cvvElement.
cvvElement.update({
  validations: [{
    type: Skyflow.ValidationRuleType.LENGTH_MATCH_RULE,
    params: {
      max: 3,
      error: 'cvv must be 3 digits',
    },
  }]
})

// Update label, placeholder properties on cardHolderNameElement.
cardHolderNameElement.update({
  label: 'CARDHOLDER NAME',
  placeholder: 'Eg: John'
});

// Update table, column, inputStyles properties on cardNumberElement.
cardNumberElement.update({
  table:'cards',
  column:'card_number',
  inputStyles:{
    base:{
      color:'blue'
    }
  }
});
```

---


## Using Skyflow File Element to upload a file

You can upload binary files to a vault using the Skyflow File Element. Use the following steps to securely upload a file.
### Step 1: Create a container

Create a container for the form elements using the container(Skyflow.ContainerType) method of the Skyflow client:

```javascript
const container = skyflowClient.container(Skyflow.ContainerType.COLLECT)
```

### Step 2: Create a File Element

Skyflow Collect Elements are defined as follows: 

```javascript
const collectElement =  {
  type: Skyflow.ElementType.FILE_INPUT,   // Skyflow.ElementType enum.
  table: 'string',             // The table this data belongs to.
  column: 'string',            // The column into which this data should be inserted.
  skyflowID: 'string',         // The skyflow_id of the record.
  inputStyles: {},             // Optional, styles that should be applied to the form element.
  labelStyles: {},             // Optional, styles that will be applied to the label of the collect element.
  errorTextStyles:{},          // Optional, styles that will be applied to the errorText of the collect element.
}
```
The `table` and `column` fields indicate which table and column the Element corresponds to. 

`skyflowID` indicates the record that stores the file.

**Notes**: 
- `skyflowID` is required while creating File element
- Use period-delimited strings to specify columns nested inside JSON fields (e.g. `address.street.line1`).

### Step 3: Mount elements to the DOM

To specify where to render Elements on your page, create placeholder `<div>` elements with unique `id` tags. For instance, the form below has an empty div with a unique id as a placeholder for a Skyflow Element. 

```html
<form>
  <div id="file"/>
  <br/>
  <button type="submit">Submit</button>
</form>
```

Now, when the `mount(domElement)` method of the Element is called, the Element is inserted in the specified div. For instance, the call below inserts the Element into the div with the id "#file".  

```javascript
element.mount('#file');
```
Use the `unmount` method to reset a Collect Element to its initial state.

```javascript
element.unmount();
```
### Step 4: Collect data from elements

When you're ready to upload the file, call the  `uploadFiles()` method on the container object.

```javascript
container.uploadFiles();
```
### File upload limitations:

- Only non-executable file are allowed to be uploaded.
- Files must have a maximum size of 32 MB
- File columns can't enable tokenization, redaction, or arrays.
- Re-uploading a file overwrites previously uploaded data.
- Partial uploads or resuming a previous upload isn't supported.

### End-to-end file upload

```javascript
// Step 1.
const container = skyflowClient.container(Skyflow.ContainerType.COLLECT);

// Step 2.
const element = container.create({
  table: 'pii_fields',
  column: 'file',
  skyflowID: '431eaa6c-5c15-4513-aa15-29f50babe882',
  inputstyles: {
    base: {
      color: '#1d1d1d',
    },
  },
  labelStyles: {
    base: {
      fontSize: '12px',
      fontWeight: 'bold',
    },
  },
  errorTextStyles: {
    base: {
      color: '#f44336',
    },
  },
  type: Skyflow.ElementType.FILE_INPUT,
});

// Step 3.
element.mount('#file'); // Assumes there is a div with id='#file' in the webpage.

// Step 4.
container.uploadFiles();
```

**Sample Response :**
```javascript
{
    fileUploadResponse: [
        {
            "skyflow_id": "431eaa6c-5c15-4513-aa15-29f50babe882",
            "fileMetadata": {
                "fileName": "kyc.jpeg",
                "fileSize": 1024,
                "fileType": "application/jpeg"
            }
        }
    ]
}
```

`fileMetadata` is included only when the element was created with `returnFileMetadata: true` (the samples above assume it). It describes the stored file: `fileName` is the name saved in the vault (the original name when `preserveFileName` is true, otherwise the generated one), `fileSize` is in bytes, and `fileType` is the MIME type.
### File upload with options:

Along with fileElementInput, you can define other options in the Options object as described below: 
```js
const options = {
 allowedFileType: String[],  // Optional, indicates the allowed file types for upload
}
```
`allowedFileType`: An array of string value that indicates the allowedFileTypes to be uploaded.

#### File upload with options example

```javascript
// Create collect Container.
const collectContainer = skyflowClient.container(Skyflow.ContainerType.COLLECT);

// Create collect elements.
const cardNumberElement = collectContainer.create({
  table: 'newTable',
  column: 'card_number',
  inputstyles: {
    base: {
      color: '#1d1d1d',
    },
  },
  labelStyles: {
    base: {
      fontSize: '12px',
      fontWeight: 'bold',
    },
  },
  errorTextStyles: {
    base: {
      color: '#f44336',
    },
  },
  placeholder: 'card number',
  label: 'Card Number',
  type: Skyflow.ElementType.CARD_NUMBER,
});
const options = { 
    allowedFileType: [".pdf",".png"];
};
const fileElement = collectContainer.create({
  table: 'newTable',
  column: 'file',
  skyflowID: '431eaa6c-5c15-4513-aa15-29f50babe882',
  inputstyles: {
    base: {
      color: '#1d1d1d',
    },
  },
  labelStyles: {
    base: {
      fontSize: '12px',
      fontWeight: 'bold',
    },
  },
  errorTextStyles: {
    base: {
      color: '#f44336',
    },
  },
  type: Skyflow.ElementType.FILE_INPUT,
},
  options
);

// Mount the elements.
cardNumberElement.mount('#collectCardNumber');
fileElement.mount('#collectFile');

// Collect and upload methods.
collectContainer.collect({});
collectContainer.uploadFiles();

```
**Sample Response for collect():**
```javascript
{
  "records": [
    {
      "table": "newTable",
      "fields": {
        "card_number": "f3907186-e7e2-466f-91e5-48e12c2bcbc1",
      }
    }
  ]
}
```
**Sample Response for file uploadFiles() :**
```javascript
{
    "fileUploadResponse": [
        {
            "skyflow_id": "431eaa6c-5c15-4513-aa15-29f50babe882",
            "fileMetadata": {
                "fileName": "kyc.jpeg",
                "fileSize": 1024,
                "fileType": "application/jpeg"
            }
        }
    ]
}
```
#### File upload with additional elements

```javascript
// Create collect Container.
const collectContainer = skyflowClient.container(Skyflow.ContainerType.COLLECT);

// Create collect elements.
const cardNumberElement = collectContainer.create({
  table: 'newTable',
  column: 'card_number',
  inputstyles: {
    base: {
      color: '#1d1d1d',
    },
  },
  labelStyles: {
    base: {
      fontSize: '12px',
      fontWeight: 'bold',
    },
  },
  errorTextStyles: {
    base: {
      color: '#f44336',
    },
  },
  placeholder: 'card number',
  label: 'Card Number',
  type: Skyflow.ElementType.CARD_NUMBER,
});

const fileElement = collectContainer.create({
  table: 'newTable',
  column: 'file',
  skyflowID: '431eaa6c-5c15-4513-aa15-29f50babe882',
  inputstyles: {
    base: {
      color: '#1d1d1d',
    },
  },
  labelStyles: {
    base: {
      fontSize: '12px',
      fontWeight: 'bold',
    },
  },
  errorTextStyles: {
    base: {
      color: '#f44336',
    },
  },
  type: Skyflow.ElementType.FILE_INPUT,
});

// Mount the elements.
cardNumberElement.mount('#collectCardNumber');
fileElement.mount('#collectFile');

// Collect and upload methods.
collectContainer.collect({});
collectContainer.uploadFiles();

```
**Sample Response for collect():**
```javascript
{
  "records": [
    {
      "table": "newTable",
      "fields": {
        "card_number": "f3907186-e7e2-466f-91e5-48e12c2bcbc1",
      }
    }
  ]
}
```
**Sample Response for file uploadFiles() :**
```javascript
{
    "fileUploadResponse": [
        {
            "skyflow_id": "431eaa6c-5c15-4513-aa15-29f50babe882",
            "fileMetadata": {
                "fileName": "kyc.jpeg",
                "fileSize": 1024,
                "fileType": "application/jpeg"
            }
        }
    ]
}
```

Note: File name should contain only alphanumeric characters and !-_.*()

# Securely collecting data client-side using Composable Elements
- [**Using Skyflow Composable Elements to collect data**](#using-skyflow-composable-elements-to-collect-data)
- [**Event listener on Composable Element**](#set-an-event-listener-on-composable-elements)
- [**Event listener on Composable Container**](#set-an-event-listener-on-a-composable-container)
- [**Update Composable Elements**](#update-composable-elements)
- [**Using Skyflow File Element to upload a file**](#using-skyflow-composable-file-element-to-upload-a-file)
- [**Using Skyflow File Element to upload multiple files**](#using-skyflow-composable-file-element-to-upload-multiple-files)


## Using Skyflow Composable Elements to collect data
Composable Elements combine multiple Skyflow Elements in a single iframe, letting you create multiple Skyflow Elements in a single row. The following steps create a composable element and securely collect data through it.

### Step 1: Create a composable container

Create a container for the composable element using the `container(Skyflow.ContainerType)` method of the Skyflow client:

``` javascript
 const collectContainer = skyflowClient.container(Skyflow.ContainerType.COMPOSABLE,containerOptions);
```
Pass an options object that contains the following keys:

1. `layout`: An array that indicates the number of rows in the container and the number of elements in each row. The index value of the array defines the number of rows, and each value in the array represents the number of elements in that row, in order.
  
    For example: `[2,1]` means the container has two rows, with two elements in the first row and one element in the second row.

    `Note`: The sum of values in the layout array should be equal to the number of elements created

2. `styles`: CSS styles to apply to the composable container.
3. `errorTextStyles`: CSS styles to apply if an error is encountered.

```javascript
const options = {
    layout: [2, 1],                           // Required
    styles: {                                 // Optional
        base: {
            border: '1px solid #DFE3EB',
            padding: '8px',
            borderRadius: '4px',
            margin: '12px 2px',
        },
    },
    errorTextStyles: {                       // Optional
        base: {
            color: 'red',
            fontFamily: '"Roboto", sans-serif'
        },
        global: {
            '@import': 'url("https://fonts.googleapis.com/css2?family=Roboto&display=swap")',
        }        
    },
};
```

### Step 2: Create Composable Elements
Composable Elements use the following schema:

```javascript
const composableElement = {
  table: 'string',             // Required. The table this data belongs to.
  column: 'string',            // Required. The column this data belongs to.
  type: Skyflow.ElementType,   // Skyflow.ElementType enum.
  inputStyles: {},             // Optional. Styles applied to the form element.
  labelStyles: {},             // Optional. Styles for the label of the collect element.
  errorTextStyles: {},         // Optional. Styles for the errorText of the collect element.
  label: 'string',             // Optional. Label for the form element.
  placeholder: 'string',       // Optional. Placeholder for the form element.
  altText: 'string',           // (DEPRECATED) Initial value for the collect element.
  validations: [],             // Optional. Array of validation rules.
}
```
The `table` and `column` fields indicate which table and column in the vault the Element correspond to.

Note: Use dot-delimited strings to specify columns nested inside JSON fields (for example, `address.street.line1`).

All elements can be styled with  [JSS](https://cssinjs.org/?v=v10.7.1) syntax.

The `inputStyles` field accepts an object of CSS properties to apply to the form element in the following states:

* `base`: all variants inherit from these styles
* `complete`: applied when the Element has valid input
* `empty`: applied when the Element has no input
* `focus`: applied when the Element has focus
* `invalid`: applied when the Element has invalid input
* `cardIcon`: applied to the card type icon in CARD_NUMBER Element
* `copyIcon`: applied to copy icon in Elements when enableCopy option is true
* `global`: used for global styles like font-family.

An example of an `inputStyles` object:

```javascript
inputStyles: {
  base: {
    border: '1px solid #eae8ee',
    padding: '10px 16px',
    borderRadius: '4px',
    color: '#1d1d1d',
    fontFamily: '"Roboto", sans-serif'
  },
  complete: {
    color: '#4caf50',
  },
  empty: {},
  focus: {},
  invalid: {
    color: '#f44336',
  },
  cardIcon: {
    position: 'absolute',
    left: '8px',
    bottom: 'calc(50% - 12px)',
  },
  copyIcon: {
    position: 'absolute',
    right: '8px',
  },
  global: {   
    '@import': 'url("https://fonts.googleapis.com/css2?family=Roboto&display=swap")',
  }
}
```
The states that are available for `labelStyles` are `base`, `focus`, `global`.
* requiredAsterisk: styles applied for the Asterisk symbol in the label.

An example `labelStyles` object:

```javascript
labelStyles: {
  base: {
    fontSize: '12px',
    fontWeight: 'bold',
    fontFamily: '"Roboto", sans-serif'
  },
  focus: {
    color: '#1d1d1d'
  },
  global: {
    '@import' :'url("https://fonts.googleapis.com/css2?family=Roboto&display=swap")',
  }
}
```

The JS SDK supports the following composable elements:

- `CARDHOLDER_NAME`
- `CARD_NUMBER`
- `EXPIRATION_DATE`
- `EXPIRATION_MONTH`
- `EXPIRATION_YEAR`
- `CVV`
- `INPUT_FIELD`
- `PIN`

`Note`: Only when the entered value in the below composable elements is valid, the focus shifts automatically. The element types are:
- `CARD_NUMBER`
- `EXPIRATION_DATE`
- `EXPIRATION_MONTH`
- `EXPIRATION_YEAR`

The `INPUT_FIELD` type is a custom UI element without any built-in validations. For information on validations, see [validations](#validations).

Along with the Composable Element definition, you can define additional options for the element:

```javascript
const options = {
    required: false,  		// Optional, indicates whether the field is marked as required. Defaults to 'false'
    enableCardIcon: true, 	// Optional, indicates whether card icon should be enabled (only applicable for CARD_NUMBER ElementType)
    format: String, 		// Optional, format for the element (only applicable currently for EXPIRATION_DATE ElementType),
    enableCopy: false 		// Optional, enables the copy icon in collect and reveal elements to copy text to clipboard. Defaults to 'false')
}
```

- `required`: Whether or not the field is marked as required. Defaults to `false`.
- `enableCardIcon`: Whether or not the icon is visible for the CARD_NUMBER element. Defaults to `true`.
- `format`: Format pattern for the element. Only applicable to EXPIRATION_DATE and EXPIRATION_YEAR element types.
- `enableCopy`: Whether or not the copy icon is visible in collect and reveal elements. Defaults to `false`.

The accepted `EXPIRATION_DATE` values are

- `MM/YY` (default)
- `MM/YYYY`
- `YY/MM`
- `YYYY/MM`


The accepted `EXPIRATION_YEAR` values are

- `YY` (default)
- `YYYY`


Once you define the Element object and options, add it to the container using the `create(element, options)` method:

```javascript
const composableElement = {
  table: 'string',             // Required, the table this data belongs to.
  column: 'string',            // Required, the column into which this data should be inserted.
  type: Skyflow.ElementType,   // Skyflow.ElementType enum.
  inputStyles: {},             // Optional, styles that should be applied to the form element.
  labelStyles: {},             // Optional, styles that will be applied to the label of the collect element.
  errorTextStyles: {},         // Optional, styles that will be applied to the errorText of the collect element.
  label: 'string',             // Optional, label for the form element.
  placeholder: 'string',       // Optional, placeholder for the form element.
  altText: 'string',           // (DEPRECATED) string that acts as an initial value for the collect element.
  validations: [],             // Optional, array of validation rules.
}

const options = {
  required: false,      // Optional, indicates whether the field is marked as required. Defaults to 'false'.
  enableCardIcon: true, // Optional, indicates whether card icon should be enabled (only applicable for CARD_NUMBER ElementType).
  format: String,       // Optional, format for the element (only applicable currently for EXPIRATION_DATE ElementType).
  enableCopy: false,    // Optional, enables the copy icon in collect and reveal elements to copy text to clipboard. Defaults to 'false').
};

const element = container.create(composableElement, options);
```

### Step 3: Mount Container to the DOM
To specify where the Elements are rendered on your page, create a placeholder `<div>` element with unique `id` attribute. Use this empty `<div>` placeholder to mount the composable container.

```javascript
<form>
  <div id="composableContainer"/>
  <br/>
  <div id="button-id"/>
  <button type="submit">Submit</button>
</form>
```
Use the composable container's `mount(domElement)` method to insert the container's Elements into the specified `<div>`. For instance, the following call inserts Elements into the `<div>` with the `id "#composableContainer"`.

```javacript
container.mount('#composableContainer');
```

### Step 4: Collect data from elements


When the form is ready to be submitted, call the container's `collect(options?)` method. The options parameter takes an object of optional parameters as follows:
- `tokens`: Whether or not tokens for the collected data are returned. Defaults to 'true'
- `additionalFields`: Non-PCI elements data to insert into the vault, specified in the records object format.
- `upsert`: To support upsert operations,  the table containing the data and a column marked as unique in that table.

```javascript
const options = {
  tokens: true,                             // Optional, indicates whether tokens for the collected data should be returned. Defaults to 'true'.
  additionalFields: {
    records: [
      {
        table: 'string',                   // Table into which record should be inserted.
        fields: {
          column1: 'value',                // Column names should match vault column names.
          // ...additional fields here.
        },
      },
      // ...additional records here.
    ],
  },                                      // Optional
  upsert: [                               // Upsert operations support in the vault                                    
    {
      table: 'string',                    // Table name
      column: 'value',                    // Unique column in the table
    },
  ],                                      // Optional
};
```

### End to end example of collecting data with Composable Elements

```javascript
// Step 1
const containerOptions = {
  layout: [2, 1],
  styles: {
    base: {
      border: '1px solid #eae8ee',
      padding: '10px 16px',
      borderRadius: '4px',
      margin: '12px 2px',
    },
  },
  errorTextStyles: {
    base: {
      color: 'red',
    },
  },
};

const composableContainer = skyflowClient.container(
  Skyflow.ContainerType.COMPOSABLE,
  containerOptions
);

// Step 2

const collectStylesOptions = {
  inputStyles: {
    base: {
      fontFamily: 'Inter',
      fontStyle: 'normal',
      fontWeight: 400,
      fontSize: '14px',
      lineHeight: '21px',
      width: '294px',
    },
  },
  labelStyles: {},
  errorTextStyles: {
    base: {},
  },
};

const cardHolderNameElement = composableContainer.create({
  table: 'pii_fields',
  column: 'first_name',
  ...collectStylesOptions,
  placeholder: 'Cardholder Name',
  type: Skyflow.ElementType.CARDHOLDER_NAME,
});

const cardNumberElement = composableContainer.create({
  table: 'pii_fields',
  column: 'card_number',
  ...collectStylesOptions,
  placeholder: 'Card Number',
  type: Skyflow.ElementType.CARD_NUMBER,
});

const cvvElement = composableContainer.create({
  table: 'pii_fields',
  column: 'cvv',
  ...collectStylesOptions,
  placeholder: 'CVV',
  type: Skyflow.ElementType.CVV,
});

// Step 3
composableContainer.mount('#composableContainer'); // Assumes there is a div with id='#composableContainer' in the webpage.

// Step 4
composableContainer.collect({
  tokens: true,
});
```
### Sample Response:

```javascript
{
    "records": [
        {
            "table": "pii_fields",
            "fields": {
                "skyflow_id": "431eaa6c-5c15-4513-aa15-29f50babe882",
                "first_name": "63b5eeee-3624-493f-825e-137a9336f882",
                "card_number": "f3907186-e7e2-466f-91e5-48e12c2bcbc1",
                "cvv": "7baf5bda-aa22-4587-a5c5-412f6f783a19",
            }
        }
    ]
}
```
For information on validations, see [validations](#validations).

### Set an event listener on Composable Elements:

You can communicate with Skyflow Elements by listening to element events:

```javascript
element.on(Skyflow.EventName,handler:function)
```


The SDK supports four events:

- `CHANGE`: Triggered when the Element's value changes.
- `READY`: Triggered when the Element is fully rendered.
- `FOCUS`: Triggered when the Element gains focus.
- `BLUR`: Triggered when the Element loses focus.

The handler `function(state) => void` is a callback function you provide that's called when the event is fired with a state object that uses the following schema:

```javascript
state : {
  elementType: Skyflow.ElementType
  isEmpty: boolean 
  isFocused: boolean
  isValid: boolean
  value: string
}
```
`Note`: Events only include element values when in the state object when env is DEV. By default, value is an empty string.

### Example Usage of Event Listener on Composable Elements

```javascript
const containerOptions = {
  layout: [1],
  styles: {
    base: {
      border: '1px solid #eae8ee',
      padding: '10px 16px',
      borderRadius: '4px',
      margin: '12px 2px',
    }
  },
  errorTextStyles: {
    base: {
      color: 'red'
    }
  }
}

const composableContainer = skyflowClient.container(Skyflow.ContainerType.COMPOSABLE, containerOptions);

const cvv = composableContainer.create({
  table: 'pii_fields',
  column: 'primary_card.cvv',
  type: Skyflow.ElementType.CVV,
});

composableContainer.mount('#cvvContainer');

// Subscribing to CHANGE event, which gets triggered when element changes.
cvv.on(Skyflow.EventName.CHANGE, state => {
// Your implementation when Change event occurs.
console.log(state);
});
```

Sample Element state object when env is `DEV`

```javascript
{
    elementType: 'CVV'
    isEmpty: false
    isFocused: true
    isValid: false
    value: '411'
}
```

Sample Element state object when env is `PROD`

```javascript
{
    elementType: 'CVV'
    isEmpty: false
    isFocused: true
    isValid: false
    value: ''
}
```

### Update composable elements 
You can update composable element properties with the `update` interface.


The `update` interface takes the below object:
```javascript
const updateElement = {
  table: 'string',       // Optional. The table this data belongs to.
  column: 'string',      // Optional. The column this data belongs to.
  inputStyles: {},       // Optional. Styles applied to the form element.
  labelStyles: {},       // Optional. Styles for the label of the element.
  errorTextStyles: {},   // Optional. Styles for the errorText of element.
  label: 'string',       // Optional. Label for the form element.
  placeholder: 'string', // Optional. Placeholder for the form element.
  validations: [],       // Optional. Array of validation rules.
};
```

Only include the properties that you want to update for the specified composable element. 

Properties your provided when you created the element remain the same until you explicitly update them.

`Note`: You can't update the `type` property of an element.

### End to end example
```javascript
const containerOptions = { layout: [2, 1] };

// Create a composable container. 
const composableContainer = skyflowClient.container(
  Skyflow.ContainerType.COMPOSABLE,
  containerOptions
);

const stylesOptions = {
  inputStyles: {
    base: {
      fontFamily: 'Inter',
      fontStyle: 'normal',
      fontWeight: 400,
      fontSize: '14px',
      lineHeight: '21px',
      width: '294px',
    },
  },
  labelStyles: {},
  errorTextStyles: {
    base: {},
  },
};

// Create composable elements.
const cardHolderNameElement = composableContainer.create({
  table: 'pii_fields',
  column: 'first_name',
  ...stylesOptions,
  placeholder: 'Cardholder Name',
  type: Skyflow.ElementType.CARDHOLDER_NAME,
});


const cardNumberElement = composableContainer.create({
  table: 'pii_fields',
  column: 'card_number',
  ...stylesOptions,
  placeholder: 'Card Number',
  type: Skyflow.ElementType.CARD_NUMBER,
});

const cvvElement = composableContainer.create({
  table: 'pii_fields',
  column: 'cvv',
  ...stylesOptions,
  placeholder: 'CVV',
  type: Skyflow.ElementType.CVV,
});

// Mount the composable container.
composableContainer.mount('#compostableContainer'); // Assumes there is a div with id='#composableContainer' in the webpage.

// ...

// Update validations property on cvvElement.
cvvElement.update({
  validations: [{
    type: Skyflow.ValidationRuleType.LENGTH_MATCH_RULE,
    params: {
      max: 3,
      error: 'cvv must be 3 digits',
    },
  }]
})

// Update label, placeholder properties on cardHolderNameElement.
cardHolderNameElement.update({
  label: 'CARDHOLDER NAME',
  placeholder: 'Eg: John'
});

// Update table, column, inputStyles properties on cardNumberElement.
cardNumberElement.update({
  table:'cards',
  column:'card_number',
  inputStyles:{
    base:{
      color:'blue'
    }
  }
});


```
### Set an event listener on a composable container
Currently, the SDK supports one event:
- `SUBMIT`: Triggered when the `Enter` key is pressed in any container element.

The handler `function(void) => void` is a callback function you provide that's called when the `SUBMIT' event fires.

### Example
```javascript
const containerOptions = { layout: [1] }

// Creating a composable container.
const composableContainer = skyflowClient.container(Skyflow.ContainerType.COMPOSABLE, containerOptions);

// Creating the element.
const cvv = composableContainer.create({
  table: 'pii_fields',
  column: 'primary_card.cvv',
  type: Skyflow.ElementType.CVV,
});

// Mounting the container.
composableContainer.mount('#cvvContainer');

// Subscribing to the `SUBMIT` event, which gets triggered when the user hits `enter` key in any container element input.
composableContainer.on(Skyflow.EventName.SUBMIT, ()=> {
  // Your implementation when the SUBMIT(enter) event occurs.
  console.log('Submit Event Listener is being Triggered.');
});
```

## Using Skyflow Composable File Element to upload a file
You can upload binary files to a vault using the Skyflow File Element. Use the following steps to securely upload a file.
### Step 1: Create a container

Create a container for the form elements using the container(Skyflow.ContainerType) method of the Skyflow client:

```javascript
const containerOptions = { layout: [1] }

// Creating a composable container.
const composableContainer = skyflowClient.container(Skyflow.ContainerType.COMPOSABLE, containerOptions);
```

### Step 2: Create a File Element

Skyflow Collect Elements are defined as follows: 

```javascript
const collectElement =  {
  type: Skyflow.ElementType.FILE_INPUT,   // Skyflow.ElementType enum.
  table: 'string',             // The table this data belongs to.
  column: 'string',            // The column into which this data should be inserted.
  skyflowID: 'string',         // The skyflow_id of the record.
  inputStyles: {},             // Optional, styles that should be applied to the form element.
  labelStyles: {},             // Optional, styles that will be applied to the label of the collect element.
  errorTextStyles:{},          // Optional, styles that will be applied to the errorText of the collect element.
}
```
The `table` and `column` fields indicate which table and column the Element corresponds to. 

`skyflowID` indicates the record that stores the file.

**Notes**: 
- `skyflowID` is required while creating File element
- Use period-delimited strings to specify columns nested inside JSON fields (e.g. `address.street.line1`).

### Step 3: Mount Container to the DOM
Mount Elements for file upload to the DOM the same way as Elements used for collecting data. Refer to Step 3 of the [section above](#step-3-mount-container-to-the-dom).

### Step 4: Collect data from elements

When you're ready to upload the file, call the  `uploadFiles()` method on the container object.

```javascript
composableContainer.uploadFiles();
```
### File upload limitations:

- Only non-executable file are allowed to be uploaded.
- Files must have a maximum size of 32 MB
- File columns can't enable tokenization, redaction, or arrays.
- Re-uploading a file overwrites previously uploaded data.
- Partial uploads or resuming a previous upload isn't supported.

### End-to-end file upload

```javascript
// Step 1.
const containerOptions = { layout: [1] }

// Creating a composable container.
const container = skyflowClient.container(Skyflow.ContainerType.COMPOSABLE, containerOptions);

// Step 2.
const element = container.create({
  table: 'pii_fields',
  column: 'file',
  skyflowID: '431eaa6c-5c15-4513-aa15-29f50babe882',
  inputstyles: {
    base: {
      color: '#1d1d1d',
    },
  },
  labelStyles: {
    base: {
      fontSize: '12px',
      fontWeight: 'bold',
    },
  },
  errorTextStyles: {
    base: {
      color: '#f44336',
    },
  },
  type: Skyflow.ElementType.FILE_INPUT,
});

// Step 3.
container.mount('#file'); // Assumes there is a div with id='#file' in the webpage.

// Step 4.
container.uploadFiles();
```

**Sample Response :**
```javascript
{
    fileUploadResponse: [
        {
            "skyflow_id": "431eaa6c-5c15-4513-aa15-29f50babe882",
            "fileMetadata": {
                "fileName": "kyc.jpeg",
                "fileSize": 1024,
                "fileType": "application/jpeg"
            }
        }
    ]
}
```
### File upload with options:

Along with fileElementInput, you can define other options in the Options object as described below: 
```js
const options = {
 allowedFileType: String[],  // Optional, indicates the allowed file types for upload
}
```
`allowedFileType`: An array of string value that indicates the allowedFileTypes to be uploaded.

#### File upload with options example

```javascript
// Create collect Container.
const containerOptions = { layout: [1] }

// Creating a composable container.
const collectContainer = skyflowClient.container(Skyflow.ContainerType.COMPOSABLE, containerOptions);

// Create collect elements.
const cardNumberElement = collectContainer.create({
  table: 'newTable',
  column: 'card_number',
  inputstyles: {
    base: {
      color: '#1d1d1d',
    },
  },
  labelStyles: {
    base: {
      fontSize: '12px',
      fontWeight: 'bold',
    },
  },
  errorTextStyles: {
    base: {
      color: '#f44336',
    },
  },
  placeholder: 'card number',
  label: 'Card Number',
  type: Skyflow.ElementType.CARD_NUMBER,
});
const options = { 
    allowedFileType: [".pdf",".png"];
};
const fileElement = collectContainer.create({
  table: 'newTable',
  column: 'file',
  skyflowID: '431eaa6c-5c15-4513-aa15-29f50babe882',
  inputstyles: {
    base: {
      color: '#1d1d1d',
    },
  },
  labelStyles: {
    base: {
      fontSize: '12px',
      fontWeight: 'bold',
    },
  },
  errorTextStyles: {
    base: {
      color: '#f44336',
    },
  },
  type: Skyflow.ElementType.FILE_INPUT,
},
  options
);

// Mount the elements.
collectContainer.mount('#collectContainer');

// Collect and upload methods.
collectContainer.collect({});
collectContainer.uploadFiles();

```
**Sample Response for collect():**
```javascript
{
  "records": [
    {
      "table": "newTable",
      "fields": {
        "card_number": "f3907186-e7e2-466f-91e5-48e12c2bcbc1",
      }
    }
  ]
}
```
**Sample Response for file uploadFiles() :**
```javascript
{
    "fileUploadResponse": [
        {
            "skyflow_id": "431eaa6c-5c15-4513-aa15-29f50babe882",
            "fileMetadata": {
                "fileName": "kyc.jpeg",
                "fileSize": 1024,
                "fileType": "application/jpeg"
            }
        }
    ]
}
```
#### File upload with additional elements

```javascript
// Create collect Container.
const containerOptions = { layout: [1,1] }

// Creating a composable container.
const collectContainer = skyflowClient.container(Skyflow.ContainerType.COMPOSABLE, containerOptions);

// Create collect elements.
const cardNumberElement = collectContainer.create({
  table: 'newTable',
  column: 'card_number',
  inputstyles: {
    base: {
      color: '#1d1d1d',
    },
  },
  labelStyles: {
    base: {
      fontSize: '12px',
      fontWeight: 'bold',
    },
  },
  errorTextStyles: {
    base: {
      color: '#f44336',
    },
  },
  placeholder: 'card number',
  label: 'Card Number',
  type: Skyflow.ElementType.CARD_NUMBER,
});

const fileElement = collectContainer.create({
  table: 'newTable',
  column: 'file',
  skyflowID: '431eaa6c-5c15-4513-aa15-29f50babe882',
  inputstyles: {
    base: {
      color: '#1d1d1d',
    },
  },
  labelStyles: {
    base: {
      fontSize: '12px',
      fontWeight: 'bold',
    },
  },
  errorTextStyles: {
    base: {
      color: '#f44336',
    },
  },
  type: Skyflow.ElementType.FILE_INPUT,
});

// Mount the elements.
cardNumberElement.mount('#collectCardNumber');
fileElement.mount('#collectFile');

// Collect and upload methods.
collectContainer.collect({});
collectContainer.uploadFiles();

```
**Sample Response for collect():**
```javascript
{
  "records": [
    {
      "table": "newTable",
      "fields": {
        "card_number": "f3907186-e7e2-466f-91e5-48e12c2bcbc1",
      }
    }
  ]
}
```
**Sample Response for file uploadFiles() :**
```javascript
{
    "fileUploadResponse": [
        {
            "skyflow_id": "431eaa6c-5c15-4513-aa15-29f50babe882",
            "fileMetadata": {
                "fileName": "kyc.jpeg",
                "fileSize": 1024,
                "fileType": "application/jpeg"
            }
        }
    ]
}
```

Note: File name should contain only alphanumeric characters and !-_.*()


## Using Skyflow Composable File Element to upload multiple files
You can upload binary files to a vault using the Skyflow File Element. Use the following steps to securely upload a file.
### Step 1: Create a container

Create a container for the form elements using the container(Skyflow.ContainerType) method of the Skyflow client:

```javascript
const containerOptions = { layout: [1] }

// Creating a composable container.
const composableContainer = skyflowClient.container(Skyflow.ContainerType.COMPOSABLE, containerOptions);
```

### Step 2: Create a File Element

Skyflow Collect Elements are defined as follows: 

```javascript
const collectElement =  {
  type: Skyflow.ElementType.MULTI_FILE_INPUT,   // Skyflow.ElementType enum.
  table: 'string',             // The table this data belongs to.
  column: 'string',            // The column into which this data should be inserted.
  inputStyles: {},             // Optional, styles that should be applied to the form element.
  labelStyles: {},             // Optional, styles that will be applied to the label of the collect element.
  errorTextStyles:{},          // Optional, styles that will be applied to the errorText of the collect element.
}
```
The `table` and `column` fields indicate which table and column the Element corresponds to. 

**Notes**:  
- Use period-delimited strings to specify columns nested inside JSON fields (e.g. `address.street.line1`).

### Step 3: Mount container to the DOM
Elements used for rendering files are mounted to the DOM the same way as Elements used for collecting data. Refer to Step 3 of the [section above](#step-3-mount-elements-to-the-dom-1).

### Step 4: Collect data from elements

When you're ready to upload the file, call the  `uploadMultipleFiles()` method on the element.

```javascript
const metaData = {card_number: '123'} // Optional: used to generate Skyflow IDs, and upload files to those IDs

element.uploadMultipleFiles();
```
Note: 
- If `MetaData` is provided, that will be used to generate Skyflow IDs, and upload files to those IDs
- If `MetaData` is not provided, the files will be uploaded as a new record.

### File upload limitations:

- Only non-executable file are allowed to be uploaded.
- Files have a default maximum size of 32 MB per file. This limit is configurable using the `maxFileSize` option.
- Up to 4 files can be uploaded at a time by default. This limit is configurable using the `maxFileCount` option.
- File columns can't enable tokenization, redaction, or arrays.
- Re-uploading a file overwrites previously uploaded data.
- Partial uploads or resuming a previous upload isn't supported.

### End-to-end file upload

```javascript
// Step 1.
const containerOptions = { layout: [1] }

// Creating a composable container.
const container = skyflowClient.container(Skyflow.ContainerType.COMPOSABLE, containerOptions);

// Step 2.
const element = container.create({
  table: 'pii_fields',
  column: 'file',
  skyflowID: '431eaa6c-5c15-4513-aa15-29f50babe882',
  inputstyles: {
    base: {
      color: '#1d1d1d',
    },
  },
  labelStyles: {
    base: {
      fontSize: '12px',
      fontWeight: 'bold',
    },
  },
  errorTextStyles: {
    base: {
      color: '#f44336',
    },
  },
  type: Skyflow.ElementType.MULTI_FILE_INPUT,
});

// Step 3.
container.mount('#file'); // Assumes there is a div with id='#file' in the webpage.

// Step 4.
element.uploadMultipleFiles();
```

**Sample Response :**
```javascript
{
    fileUploadResponse: [
        {
            "skyflow_id": "431eaa6c-5c15-4513-aa15-29f50babe882",
            "fileMetadata": {
                "fileName": "kyc.jpeg",
                "fileSize": 1024,
                "fileType": "application/jpeg"
            }
        }
    ]
}
```
### File upload with options:

Along with fileElementInput, you can define other options in the Options object as described below: 
```js
const options = {
  allowedFileType: String[],  // Optional. Restricts uploads to the listed file extensions (e.g. [".pdf", ".png"]).
  blockEmptyFiles: Boolean,   // Optional. When true, rejects files with 0 bytes. Default: false.
  preserveFileName: Boolean,  // Optional. When true, keeps the original filename on upload. Default: true.
  returnFileMetadata: Boolean, // Optional. When true, each upload response entry includes fileMetadata. Default: false.
  maxFileSize: Number,        // Optional. Maximum size in bytes for each individual file. Default: 32000000 (32 MB).
  maxFileCount: Number,       // Optional. Maximum number of files that can be selected at once. Must be a positive integer. Default: 4.
}
```

- `allowedFileType`: An array of strings indicating which file extensions are accepted for upload.
- `blockEmptyFiles`: When `true`, files with a size of 0 bytes are rejected.
- `preserveFileName`: When `true`, the original filename is preserved on upload. Defaults to `true`.
- `returnFileMetadata`: When `true`, the vault returns `fileMetadata` (`fileName`, `fileSize`, `fileType`) for each uploaded file and it is included in the `fileUploadResponse` entry. Defaults to `false`, matching the vault API default. Supported on `FILE_INPUT` and `MULTI_FILE_INPUT` elements in both collect and composable containers.
- `maxFileSize`: Maximum allowed size **per file**, in bytes. If any file exceeds this limit, a validation error is shown with the filename. Defaults to `32000000` (32 MB). Only applies to `MULTI_FILE_INPUT` elements.
- `maxFileCount`: Maximum number of files that can be selected for a single upload. Must be a positive integer. Defaults to `4`. Only applies to `MULTI_FILE_INPUT` elements.

#### File upload with options example

```javascript
// Create collect Container.
const containerOptions = { layout: [1] }

// Creating a composable container.
const collectContainer = skyflowClient.container(Skyflow.ContainerType.COMPOSABLE, containerOptions);

// Create collect elements.
const cardNumberElement = collectContainer.create({
  table: 'newTable',
  column: 'card_number',
  inputstyles: {
    base: {
      color: '#1d1d1d',
    },
  },
  labelStyles: {
    base: {
      fontSize: '12px',
      fontWeight: 'bold',
    },
  },
  errorTextStyles: {
    base: {
      color: '#f44336',
    },
  },
  placeholder: 'card number',
  label: 'Card Number',
  type: Skyflow.ElementType.CARD_NUMBER,
});
const options = {
  allowedFileType: [".pdf", ".png"],
  maxFileSize: 5000000,   // 5 MB per file
  maxFileCount: 3,        // up to 3 files at once
};
const fileElement = collectContainer.create({
  table: 'newTable',
  column: 'file',
  skyflowID: '431eaa6c-5c15-4513-aa15-29f50babe882',
  inputstyles: {
    base: {
      color: '#1d1d1d',
    },
  },
  labelStyles: {
    base: {
      fontSize: '12px',
      fontWeight: 'bold',
    },
  },
  errorTextStyles: {
    base: {
      color: '#f44336',
    },
  },
  type: Skyflow.ElementType.MULTI_FILE_INPUT,
},
  options
);

// Mount the elements.
collectContainer.mount('#collectContainer');

// Collect and upload methods.
collectContainer.collect({});
fileElement.uploadMultipleFiles();

```
**Sample Response for collect():**
```javascript
{
  "records": [
    {
      "table": "newTable",
      "fields": {
        "card_number": "f3907186-e7e2-466f-91e5-48e12c2bcbc1",
      }
    }
  ]
}
```
**Sample Response for file uploadFiles() :**
```javascript
{
    "fileUploadResponse": [
        {
            "skyflow_id": "431eaa6c-5c15-4513-aa15-29f50babe882",
            "fileMetadata": {
                "fileName": "kyc.jpeg",
                "fileSize": 1024,
                "fileType": "application/jpeg"
            }
        }
    ]
}
```
#### File upload with additional elements

```javascript
// Create collect Container.
const containerOptions = { layout: [1,1] }

// Creating a composable container.
const collectContainer = skyflowClient.container(Skyflow.ContainerType.COMPOSABLE, containerOptions);

// Create collect elements.
const cardNumberElement = collectContainer.create({
  table: 'newTable',
  column: 'card_number',
  inputstyles: {
    base: {
      color: '#1d1d1d',
    },
  },
  labelStyles: {
    base: {
      fontSize: '12px',
      fontWeight: 'bold',
    },
  },
  errorTextStyles: {
    base: {
      color: '#f44336',
    },
  },
  placeholder: 'card number',
  label: 'Card Number',
  type: Skyflow.ElementType.CARD_NUMBER,
});

const fileElement = collectContainer.create({
  table: 'newTable',
  column: 'file',
  skyflowID: '431eaa6c-5c15-4513-aa15-29f50babe882',
  inputstyles: {
    base: {
      color: '#1d1d1d',
    },
  },
  labelStyles: {
    base: {
      fontSize: '12px',
      fontWeight: 'bold',
    },
  },
  errorTextStyles: {
    base: {
      color: '#f44336',
    },
  },
  type: Skyflow.ElementType.MULTI_FILE_INPUT,
});

// Mount the elements.
collectContainer.mount('#collectContainer');

// Collect and upload methods.
collectContainer.collect({});
fileElement.uploadMultipleFiles();

```
**Sample Response for collect():**
```javascript
{
  "records": [
    {
      "table": "newTable",
      "fields": {
        "card_number": "f3907186-e7e2-466f-91e5-48e12c2bcbc1",
      }
    }
  ]
}
```
**Sample Response for file uploadFiles() :**
```javascript
{
    "fileUploadResponse": [
        {
            "skyflow_id": "431eaa6c-5c15-4513-aa15-29f50babe882",
            "fileMetadata": {
                "fileName": "kyc.jpeg",
                "fileSize": 1024,
                "fileType": "application/jpeg"
            }
        },
        {
            "skyflow_id": "546eaa6c-5c15-4513-aa15-29f50babe809",
            "fileMetadata": {
                "fileName": "kyc.jpeg",
                "fileSize": 1024,
                "fileType": "application/jpeg"
            }
        }
    ]
}
```
Note: File name should contain only alphanumeric characters and !-_.*()

---


# Securely revealing data client-side
-  [**Retrieving data from the vault**](#retrieving-data-from-the-vault)
-  [**Using Skyflow Elements to reveal data**](#using-skyflow-elements-to-reveal-data)
-  [**UI Error for Reveal Elements**](#ui-error-for-reveal-elements)
-  [**Set token for Reveal Elements**](#set-token-for-reveal-elements)
-  [**Set and clear altText for Reveal Elements**](#set-and-clear-alttext-for-reveal-elements)
-  [**Render a file with a File Element**](#render-a-file-with-a-file-element)
-  [**Update Reveal Elements**](#update-reveal-elements)
-  [**Using Composable Reveal Elements to reveal data**](#using-composable-reveal-elements-to-reveal-data)
-  [**Update Composable Reveal Elements**](#update-reveal-composable-elements)
-  [**Render a file with a composable file element**](#render-a-file-with-a-composable-file-element)


## Retrieving data from the vault

For non-PCI use-cases, retrieving data from the vault and revealing it in the browser can be done either using the SkyflowID's, unique column values or tokens as described below

- ### Using Skyflow tokens
    In order to retrieve data from your vault using tokens that you have previously generated for that data, you can use the `detokenize(records)` method. The records parameter takes a JSON object that contains `records` to be fetched as shown below.

```javascript
const records = {
  records: [
    {
      token: 'string', // Token for the record to be fetched.
      redaction: RedactionType // Optional. Redaction to be applied for retrieved data.
    },
  ],
};

Note: If you do not provide a redaction type, RedactionType.PLAIN_TEXT is the default.

skyflow.detokenize(records);
```
An [example](https://github.com/skyflowapi/skyflow-js/blob/main/packages/skyflow-js/samples/using-script-tag/pure-js.html) of a detokenize call: 

```javascript
skyflow.detokenize({
  records: [
    {
      token: '<TOKEN_1>,
    },
    {
     token: '<TOKEN_2>',
     redaction: Skyflow.RedactionType.MASKED
    }
  ],
});
```

The sample response:
```javascript
{
  "records": [
    {
      "token": "<TOKEN_3>",
      "value": "1990-01-01",
      "valueType": "STRING"
    },
    {
     "token": "<TOKEN_2>",
     "value": "xxxxxxer",
     "valueType": "STRING"
   }
  ]
}
```

- ### Using Skyflow ID's or Unique Column Values
    You can retrieve data from the vault with the `get(records, options)` method using either Skyflow IDs or unique column values.

    The records parameter accepts a JSON object that contains an array of either Skyflow IDs or unique column names and values.

    The options is an optional `IGetOptions` object that retrieves the tokens for SkyflowIDs.
 
    Notes:

    - You can use either Skyflow IDs or unique values to retrieve records. You can't use both at the same time.
    - `options` parameter is applicable only for retrieving tokens using Skyflow ID.
    - You can't pass options along with the redaction type.
    - `tokens` defaults to false.
    
    Skyflow.RedactionTypes accepts four values:
    - `PLAIN_TEXT`
    - `MASKED`
    - `REDACTED`
    - `DEFAULT`

    You must apply a redaction type to retrieve data.

#### Schema (Skyflow IDs)

```javascript
data = {
 records: [
   {
     ids: ["SKYFLOW_ID_1", "SKYFLOW_ID_2"],      // List of skyflow_ids for the records to fetch.
     table: "NAME_OF_SKYFLOW_TABLE",             // Name of table holding the records in the vault.
     redaction: Skyflow.RedactionType,           // Redaction type to apply to retrieved data.
   },
 ],
};
```
#### Schema (Unique column values)

```javascript
data = {
 records: [
   {
     table: "NAME_OF_SKYFLOW_TABLE",        // Name of table holding the records in the vault.
     columnName: "UNIQUE_COLUMN_NAME",      // Unique column name in the vault.
     columnValues: [                        // List of given unique column values. 
       "<COLUMN_VALUE_2>",
       "<COLUMN_VALUE_3>",
     ],                                     // Required when specifying a unique column
     redaction: Skyflow.RedactionType,      // Redaction type applies to retrieved data.

   },
 ],
};
```
[Example usage (Skyflow IDs)](https://github.com/skyflowapi/skyflow-js/blob/main/packages/skyflow-js/samples/using-script-tag/get-pure-js.html)

```javascript
skyflow.get({
 records: [
   {
     ids: ["f8d8a622-b557-4c6b-a12c-c5ebe0b0bfd9"],
     table: "cards",
     redaction: Skyflow.RedactionType.PLAIN_TEXT,
   },
   {
     ids: ["da26de53-95d5-4bdb-99db-8d8c66a35ff9"],
     table: "contacts",
     redaction: Skyflow.RedactionType.PLAIN_TEXT,
   },
 ],
});
```
Example response

```javascript
{
   "records": [
       {
           "fields": {
              "card_number": "4111111111111111",
              "cvv": "127",
              "expiry_date": "11/2035",
              "fullname": "myname",
              "id": "f8d8a622-b557-4c6b-a12c-c5ebe0b0bfd9"
           },
           "table": "cards"
       }
   ],
   "errors": [
       {
           "error": {
              "code": "404",
              "description": "No Records Found"
           },
           "ids": ["da26de53-95d5-4bdb-99db-8d8c66a35ff9"]
       }
   ]
}
```
[Example usage (Unique column values)](https://github.com/skyflowapi/skyflow-js/blob/main/packages/skyflow-js/samples/using-script-tag/get-pure-js.html)

```javascript
skyflow.get({
 records: [
   {
   table: "cards",
   redaction: RedactionType.PLAIN_TEXT,
   columnName: "card_id",
   columnValues: ["123", "456"],
  }
 ],
});
```
Sample response: 
```javascript
{
   "records": [
       {
           "fields": {
               "card_id": "123",
               "expiry_date": "11/35",
               "fullname": "myname",
               "id": "f8d2-b557-4c6b-a12c-c5ebfd9"
           },
           "table": "cards"
       },
       {
           "fields": {
               "card_id": "456",
               "expiry_date": "10/23",
               "fullname": "sam",
               "id": "da53-95d5-4bdb-99db-8d8c5ff9"
           },
           "table": "cards"
       }
   ]
}
```

[Example usage (Fetch tokens using Skyflow IDs)](https://github.com/skyflowapi/skyflow-js/blob/main/packages/skyflow-js/samples/using-script-tag/get-pure-js.html)
```javascript
skyflow.get({
 records: [
   {
     ids: [
      "f8d8a622-b557-4c6b-a12c-c5ebe0b0bfd9",
      "da26de53-95d5-4bdb-99db-8d8c66a35ff9"
    ],
     table: "cards",
   },
 ],
}, { tokens: true });
```
Sample response: 
```javascript
{
  "records": [
    {
      "fields": {
        "card_id": "f689e421-4cf8-4438-8dbd-cc8e7654b7d9",
        "expiry_date": "d9ef1cb8-5c22-48b0-b769-64ac20ccee01",
        "fullname": "37480f82-d237-4efc-a06a-ebe57121be06",
        "id": "f8d2-b557-4c6b-a12c-c5ebfd9"
      },
      "table": "cards"
    },
    {
      "fields": {
        "card_id": "d794b64c-e283-4fb8-8eef-9f6710730b69",
        "expiry_date": "ff848fc3-a093-4ed4-9414-877b74a33111",
        "fullname": "dfb6c247-3ee6-4fd2-8d1e-19d8e11c25ce",
        "id": "da53-95d5-4bdb-99db-8d8c5ff9"
      },
      "table": "cards"
    }
  ]
}
```

## Using Skyflow Elements to reveal data

Skyflow Elements can be used to securely reveal data in a browser without exposing your front end to the sensitive data. This is great for use cases like card issuance where you may want to reveal the card number to a user without increasing your PCI compliance scope. 

### Step 1: Create a container
To start, create a container using the `container(Skyflow.ContainerType)` method of the Skyflow client as shown below.

```javascript
const container = skyflowClient.container(Skyflow.ContainerType.REVEAL)
```

### Step 2: Create a reveal Element

Then define a Skyflow Element to reveal data as shown below. 

```javascript
const revealElement = {
  token: 'string',     // Required, token of the data being revealed.
  inputStyles: {},     // Optional, styles to be applied to the element.
  labelStyles: {},     // Optional, styles to be applied to the label of the reveal element.
  errorTextStyles: {}, // Optional, styles that will be applied to the errorText of the reveal element.
  label: 'string',     // Optional, label for the form element.
  altText: 'string',   // Optional, string that is shown before reveal, will show token if altText is not provided.
  redaction: RedactionType, //Optional, Redaction Type to be applied to data, RedactionType.PLAIN_TEXT will be applied if not provided.
};
```

Note: If you don't provide a redaction type, RedactionType.PLAIN_TEXT will apply by default.

The `inputStyles`, `labelStyles` and  `errorTextStyles` parameters accepts a styles object as described in the [previous section](#step-2-create-a-collect-element) for collecting data. But for reveal element, `inputStyles` accepts only `base` variant, `copyIcon` and `global` style objects. 

An example of a inputStyles object:

```javascript
inputStyles: {
  base: {
    color: '#1d1d1d',
  },
  copyIcon: {
    position: 'absolute',
    right: '8px',
    top: 'calc(50% - 10px)',
  },
  global: {
    '@import' :'url("https://fonts.googleapis.com/css2?family=Roboto&display=swap")',
  }
},
```

An example of a labelStyles object:

```javascript
labelStyles: {
  base: {
    fontSize: '12px',
    fontWeight: 'bold',
  },
  global: {
    '@import' :'url("https://fonts.googleapis.com/css2?family=Roboto&display=swap")',
  }
},
```

An example of a errorTextStyles object:

```javascript
errorTextStyles: {
  base: {
    color: '#f44336',
  },
  global: {
    '@import' :'url("https://fonts.googleapis.com/css2?family=Roboto&display=swap")',
  }
},
```

Along with RevealElementInput, you can define other options in the RevealElementOptions object as described below: 
```js
const options = {
  enableCopy: false,    // Optional, enables the copy icon to reveal elements to copy text to clipboard. Defaults to 'false').
 format: String,        // Optional, format for the element 
 translation: {}        // Optional, indicates the allowed data type value for format. 
}
```

`format`: A string value that indicates how the reveal element should display the value, including placeholder characters that map to keys `translation` If `translation` isn't specified to any character in the `format` value is considered as a string literal.

`translation`: An object of key value pairs, where the key is a character that appears in `format` and the value is a simple regex pattern of acceptable inputs for that character. Each key can only appear once. Defaults to `{ ‘X’: ‘[0-9]’ }`.

**Reveal Element Options examples:**
Example 1
```js
const revealElementInput = {
 token: '<token>' 
};

const options = {
  format: '(XXX) XXX-XXXX',
  translation: { 'X': '[0-9]'} 
};

const revealElement = revealContainer.create(revealElementInput,options);
```

Value from vault: "1234121234"
Revealed Value displayed in element: "(123) 412-1234"

Example 2:
```js
const revealElementInput = {
 token: '<token>' 
};

const options = {
  format: 'XXXX-XXXXXX-XXXXX',
  translation: { 'X': '[0-9]' } 
};

const revealElement = revealContainer.create(revealElementInput,options);
```

Value from vault: "374200000000004"
Revealed Value displayed in element: "3742-000000-00004"

Once you've defined a Skyflow Element, you can use the `create(element)` method of the container to create the Element as shown below: 

```javascript
const element = container.create(revealElement)
```

### Step 3: Mount Elements to the DOM

Elements used for revealing data are mounted to the DOM the same way as Elements used for collecting data. Refer to Step 3 of the [section above](#step-3-mount-elements-to-the-dom).


### Step 4: Reveal data
When the sensitive data is ready to be retrieved and revealed, call the `reveal()` method on the container as shown below: 

```javascript
container
  .reveal()
  .then(data => {
    // Handle success.
  })
  .catch(err => {
    // Handle error.
  });
```


### End to end example of all steps

**[Sample Code:](https://github.com/skyflowapi/skyflow-js/blob/main/packages/skyflow-js/samples/using-script-tag/skyflow-elements.html)**
```javascript
// Step 1.
const container = skyflowClient.container(Skyflow.ContainerType.REVEAL);

// Step 2.
const cardNumberElement = container.create({
  token: '<TOKEN_4>',
  inputStyles: {
    base: {
      color: '#1d1d1d',
    },
  },
  labelStyles: {
    base: {
      fontSize: '12px',
    },
  },
  errorTextStyles: {
    base: {
      color: '#f44336',
    },
  },
  label: 'card_number',
  altText: 'XXXX XXXX XXXX XXXX',
  redaction: Skyflow.RedactionType.MASKED
});

const cvvElement = container.create({
  token: '<TOKEN_5>',
  inputStyles: {
    base: {
      color: '#1d1d1d',
    },
  },
  label: 'cvv',
  altText: 'XXX',
});

const expiryDate= container.create({
 token: '<TOKEN_6>',
 inputStyles: {
   base: {
     color: '#1d1d1d',
   },
 },
 label: 'expiryDate',
 altText: 'MM/YYYY',
});
// Step 3.
cardNumberElement.mount('#cardNumber'); // Assumes there is a placeholder div with id='cardNumber' on the page
cvvElement.mount('#cvv');               // Assumes there is a placeholder div with id='cvv' on the page
expiryDate.mount('#expiryDate');        // Assumes there is a placeholder div with id='expiryDate' on the page

// Step 4.
container
  .reveal()
  .then(data => {
    // Handle success.
  })
  .catch(err => {
    // Handle error.
  });
```

The response below shows that some tokens assigned to the reveal elements get revealed successfully, while others fail and remain unrevealed.

### Sample Response

```
{
  "success": [
     {
     "token": "<TOKEN_4>",
     "value": "xxxxxxxxx4163"
     "valueType": "STRING"
   },
   {
     "token": "<TOKEN_6>",
     "value": "12/2098"
     "valueType": "STRING"
   }
  ],
 "errors": [
    {
       "token": "<TOKEN_5>",
       "error": {
         "code": 404,
         "description": "Tokens not found for <TOKEN_5>"
       } 
   }   
  ]
}
```

### UI Error for Reveal Elements
Helps to display custom error messages on the Skyflow Elements through the methods `setError` and `resetError` on the elements.

`setError(error: string)` method is used to set the error text for the element, when this method is triggered, all the current errors present on the element will be overridden with the custom error message passed. This error will be displayed on the element until `resetError()` is triggered on the same element.

`resetError()` method is used to clear the custom error message that is set using `setError`.

##### Sample code snippet for setError and resetError

```javascript
const container = skyflowClient.container(Skyflow.ContainerType.REVEAL);

const cardNumber = container.create({
  token: '<TOKEN_5>',
});

// Set custom error.
cardNumber.setError('custom error');

// Reset custom error.
cardNumber.resetError();
```

### Override default error messages

You can override the default error messages with custom ones by using `setErrorOverride`. This is especially useful to override default error messages in non-English languages.

```javascript
const container = skyflowClient.container(Skyflow.ContainerType.REVEAL);

const cardNumber = container.create({
  token: '<TOKEN_5>',
});

const revealButton = document.getElementById('revealPCIData');

if (revealButton) {
  revealButton.addEventListener('click', () => {
    revealContainer.reveal().then((res) => {
      //handle reveal response
    }).catch((err) => {
      cardNumber.setErrorOverride("custom error")
    });
  });
}
```

### Set token for Reveal Elements

The `setToken(value: string)` method can be used to set the token of the Reveal Element. If no altText is set, the set token will be displayed on the UI as well. If altText is set, then there will be no change in the UI but the token of the element will be internally updated.

##### Sample code snippet for setToken
```javascript
const container = skyflowClient.container(Skyflow.ContainerType.REVEAL);

const cardNumber = container.create({
  altText: 'Card Number',
});

// Set token.
cardNumber.setToken('<TOKEN_5>');
```
### Set and Clear altText for Reveal Elements
The `setAltText(value: string)` method can be used to set the altText of the Reveal Element. This will cause the altText to be displayed in the UI regardless of whether the token or value is currently being displayed.

`clearAltText()` method can be used to clear the altText, this will cause the element to display the token or actual value of the element. If the element has no token, the element will be empty.
##### Sample code snippet for setAltText and clearAltText

```javascript
const container = skyflowClient.container(Skyflow.ContainerType.REVEAL);

const cardNumber = container.create({
  token: '<TOKEN_5>',
});

// Set altText.
cardNumber.setAltText('Card Number');

// Clear altText.
cardNumber.clearAltText();

```

## Render a file with a File Element

You can render files using the Skyflow File Element. Use the following steps to securely render a file.

### Step 1: Create a container
Create a container for the form elements using the container(Skyflow.ContainerType) method of the Skyflow client:

```javascript
const container = skyflowClient.container(Skyflow.ContainerType.REVEAL)
```

### Step 2: Create a File Element
Define a Skyflow Element to render the file as shown below.

```javascript
const fileElement = {  
  inputStyles: {},     // Optional, styles to be applied to the element.
  errorTextStyles: {}, // Optional, styles that will be applied to the errorText of the render element.
  altText: 'string',   // Optional, string that is shown before file render call
  skyflowID: 'string', // Required, skyflow id of the file to render
  column: 'string',    // Required, column name of the file to render
  table: 'string',     // Required, table name of the file to render
};
```
The inputStyles and errorTextStyles parameters accept a styles object as described in the [previous section](https://github.com/skyflowapi/skyflow-js#step-2-create-a-collect-element) for collecting data. But for render file elements, inputStyles accepts only base variant, global style objects.

#### File render options
`create()` accepts an options object as its second argument. For file render elements it supports:

```javascript
const options = {
  returnFileMetadata: true, // Optional. When true, the render response includes fileMetadata (fileName, fileSizeKB, fileType). Default: true.
};

const fileElement = container.create(fileElementInput, options);
```

An example of a inputStyles object:

```javascript
inputStyles: {
  base: {
      height: '400px',
      width: '300px',
  },
  global: {
    '@import' :'url("https://fonts.googleapis.com/css2?family=Roboto&display=swap")',
  }
}
```
An example of a errorTextStyles object:
```javascript
errorTextStyles: {
  base: {
    color: '#f44336',
  },
  global: {
    '@import' :'url("https://fonts.googleapis.com/css2?family=Roboto&display=swap")',
  }
}
```

### Step 3: Mount Elements to the DOM
Elements used for rendering files are mounted to the DOM the same way as Elements used for collecting data. Refer to Step 3 of the [section above](https://github.com/skyflowapi/skyflow-js#step-3-mount-elements-to-the-dom).

### Step 4: Render File
After you create and mount the element, call the `renderFile()` method on the element as shown below:
```javascript
fileElement
  .renderFile()
  .then(data => {
    // Handle success.
  })
  .catch(err => {
    // Handle error.
  });
```

### End to end example of file render
```javascript
// Step 1.
const container = skyflowClient.container(Skyflow.ContainerType.REVEAL);

// REPLACE with your custom implementation to fetch skyflow_id from backend service.
// Sample implementation
fetch("<BACKEND_URL>")
  .then((response) => {

    // on successful fetch skyflow_id
    const skyflowID = response.skyflow_id;

    // Step 2.
    const fileElement = container.create({
      skyflowID: "<TOKEN_4>",
      column: "file",
      table: "table",
      inputStyles: {
        base: {
          height: "400px",
          width: "300px",
        },
      },
      errorTextStyles: {
        base: {
          color: "#f44336",
        },
      },
      altText: "This is an altText",
    });
    // Step 3.
    fileElement.mount("#renderFile"); // Assumes there is a placeholder div with id=renderFile on the page

    const renderButton = document.getElementById("renderFiles"); // button to call render file

    if (renderButton) {
      renderButton.addEventListener("click", () => {
    
    // Step 4.
        fileElement
          .renderFile()
          .then((data) => {
            // Handle success.
          })
          .catch((err) => {
            // Handle error.
          });
      });
    }
  })
  .catch((err) => {
    // failed to fetch skyflow_id
    console.log(err);
  });

```

### Sample Success Response
```json
{
  "success": [
     {
     "skyflow_id": "<TOKEN_4>",
     "column": "file"
   },
  ]
}
```

## Update Reveal Elements

You can update reveal element properties with the `update` interface.

The `update` interface takes the below object:
```javascript
const updateElement = {
  token: 'string',          // Optional, token of the data being revealed.
  inputStyles: {},          // Optional, styles to be applied to the element.
  labelStyles: {},          // Optional, styles to be applied to the label of the reveal element.
  errorTextStyles: {},      // Optional, styles that will be applied to the errorText of the reveal element.
  label: 'string',          // Optional, label for the form element.
  altText: 'string',        // Optional, string that is shown before reveal, will show token if altText is not provided.
  redaction: RedactionType, // Optional, Redaction Type to be applied to data.
  skyflowID: 'string',      // Optional, Skyflow ID of the file to render.
  table: 'string',          // Optional, table name of the file to render.
  column: 'string'          // Optional, column name of the file to render. 
};
```

Only include the properties that you want to update for the specified reveal element. 

Properties your provided when you created the element remain the same until you explicitly update them.

### End to end example
```javascript
// Create a reveal container. 
const revealContainer = skyflowClient.container(Skyflow.ContainerType.REVEAL);

const stylesOptions = {
  inputStyles: {
    base: {
      fontFamily: 'Inter',
      fontStyle: 'normal',
      fontWeight: 400,
      fontSize: '14px',
      lineHeight: '21px',
      width: '294px',
    },
  },
  labelStyles: {},
  errorTextStyles: {
    base: {
      color: '#f44336'
    },
  },
};

// Create reveal elements
const cardHolderNameRevealElement = revealContainer.create({
  token: '<TOKEN_7>',
  altText: 'first name',
  ...stylesOptions,
  label: 'Card Holder Name',
});

const cardNumberRevealElement = revealContainer.create({
  token: '<TOKEN_8>',
  altText: 'xxxx',
  ...stylesOptions,
  label: 'Card Number',
  redaction: 'RedactionType.CARD_NUMBER'
});

// Mount the reveal elements.
cardHolderNameRevealElement.mount('#cardHolderNameRevealElement'); // Assumes there is a div with id='#cardHolderNameRevealElement' in the webpage.
cardNumberRevealElement.mount('#cardNumberRevealElement'); // Assumes there is a div with id='#cardNumberRevealElement' in the webpage.

// ...

// Update label, labelStyles properties on cardHolderNameRevealElement.
cardHolderNameRevealElement.update({
  label: 'CARDHOLDER NAME',
  labelStyles: {
    base: {
      color: '#aa11aa'
    }
  }
});

// Update inputStyles, errorTextStyles properties on cardNumberRevealElement.
cardNumberRevealElement.update({
  inputStyles: {
    base: {
      color: '#fff',
      backgroundColor: '#000',
      borderColor: '#f00',
      borderWidth: '5px'
    }
  },
  errorTextStyles: {
    base: {
      backgroundColor: '#000',
    }
  }
});
```

---


## Using Composable Reveal Elements to reveal data

Composable Reveal Elements combine multiple Skyflow Elements in a single iframe, letting you create multiple Skyflow Elements in a single row. The following steps create a composable reveal element and securely collect data through it.

### Step 1: Create a composable reveal container

Create a container for the composable reveal element using the `container(Skyflow.ContainerType)` method of the Skyflow client:

``` javascript
 const revealComposableContainer = skyflowClient.container(Skyflow.ContainerType.COMPOSE_REVEAL, containerOptions);
```
Pass an options object that contains the following keys:

1. `layout`: An array that indicates the number of rows in the container and the number of elements in each row. The index value of the array defines the number of rows, and each value in the array represents the number of elements in that row, in order.
  
    For example: `[2,1]` means the container has two rows, with two elements in the first row and one element in the second row.

    `Note`: The sum of values in the layout array should be equal to the number of elements created

2. `styles`: CSS styles to apply to the reveal composable container.
3. `errorTextStyles`: CSS styles to apply if an error is encountered.

```javascript
const containerOptions = {
    layout: [2, 1],                           // Required
    styles: {                                 // Optional
        base: {
            border: '1px solid #DFE3EB',
            padding: '8px',
            borderRadius: '4px',
            margin: '12px 2px',
        },
    },
    errorTextStyles: {                       // Optional
        base: {
            color: 'red',
            fontFamily: '"Roboto", sans-serif'
        },
        global: {
            '@import': 'url("https://fonts.googleapis.com/css2?family=Roboto&display=swap")',
        }        
    },
};
```

### Step 2: Create Composable Reveal Elements
Composable Reveal Elements use the following schema:

```javascript
const revealComposableElement = {
  token: 'string',     // Required, token of the data being revealed.
  inputStyles: {},     // Optional, styles to be applied to the element.
  labelStyles: {},     // Optional, styles to be applied to the label of the reveal element.
  errorTextStyles: {}, // Optional, styles that will be applied to the errorText of the reveal element.
  label: 'string',     // Optional, label for the form element.
  altText: 'string',   // Optional, string that is shown before reveal, will show token if altText is not provided.
  redaction: RedactionType, //Optional, Redaction Type to be applied to data, RedactionType.PLAIN_TEXT will be applied if not provided.
};
```
Note: If you don't provide a redaction type, RedactionType.PLAIN_TEXT will apply by default.

The `inputStyles`, `labelStyles` and  `errorTextStyles` parameters accepts a styles object as described in the [previous section](#step-2-create-a-collect-element) for collecting data. But for reveal element, `inputStyles` accepts only `base` variant, `copyIcon` and `global` style objects. 

An example of a inputStyles object:

```javascript
inputStyles: {
  base: {
    color: '#1d1d1d',
  },
  copyIcon: {
    position: 'absolute',
    right: '8px',
    top: 'calc(50% - 10px)',
  },
  global: {
    '@import' :'url("https://fonts.googleapis.com/css2?family=Roboto&display=swap")',
  }
},
```

An example of a labelStyles object:

```javascript
labelStyles: {
  base: {
    fontSize: '12px',
    fontWeight: 'bold',
  },
  global: {
    '@import' :'url("https://fonts.googleapis.com/css2?family=Roboto&display=swap")',
  }
},
```

An example of a errorTextStyles object:

```javascript
errorTextStyles: {
  base: {
    color: '#f44336',
  },
  global: {
    '@import' :'url("https://fonts.googleapis.com/css2?family=Roboto&display=swap")',
  }
},
```

Along with RevealElementInput, you can define other options in the RevealElementOptions object as described below: 
```js
const options = {
  enableCopy: false,    // Optional, enables the copy icon to reveal elements to copy text to clipboard. Defaults to 'false').
 format: String,        // Optional, format for the element 
 translation: {}        // Optional, indicates the allowed data type value for format. 
}
```

`format`: A string value that indicates how the reveal element should display the value, including placeholder characters that map to keys `translation` If `translation` isn't specified to any character in the `format` value is considered as a string literal.

`translation`: An object of key value pairs, where the key is a character that appears in `format` and the value is a simple regex pattern of acceptable inputs for that character. Each key can only appear once. Defaults to `{ ‘X’: ‘[0-9]’ }`.

**Reveal Element Options examples:**
Example 1
```js
const revealElementInput = {
 token: '<token>' 
};

const options = {
  format: '(XXX) XXX-XXXX',
  translation: { 'X': '[0-9]'} 
};

const revealElement = revealComposableContainer.create(revealElementInput,options);
```

Value from vault: "1234121234"
Revealed Value displayed in element: "(123) 412-1234"

Example 2:
```js
const revealElementInput = {
 token: '<token>' 
};

const options = {
  format: 'XXXX-XXXXXX-XXXXX',
  translation: { 'X': '[0-9]' } 
};

const revealElement = revealComposableContainer.create(revealElementInput,options);
```

Value from vault: "374200000000004"
Revealed Value displayed in element: "3742-000000-00004"

Once you've defined a Skyflow Element, you can use the `create(element)` method of the container to create the Element as shown below: 

```javascript
const element = revealComposableContainer.create(revealElement)
```

### Step 3: Mount Container to the DOM
To specify where the Elements are rendered on your page, create a placeholder `<div>` element with unique `id` attribute. Use this empty `<div>` placeholder to mount the composable reveal container.

```javascript
<form>
  <div id="composableRevealContainer"/>
  <br/>
  <div id="button-id"/>
  <button type="submit">Submit</button>
</form>
```
Use the composable container's `mount(domElement)` method to insert the container's Elements into the specified `<div>`. For instance, the following call inserts Elements into the `<div>` with the `id "#composableContainer"`.

```javacript
revealComposableContainer.mount('#composableRevealContainer');
```

### Step 4: Reveal data
When the sensitive data is ready to be retrieved and revealed, call the `reveal()` method on the container as shown below: 

```javascript
container
  .reveal()
  .then(data => {
    // Handle success.
  })
  .catch(err => {
    // Handle error.
  });
```

### End to end example of reveal data with Composable Reveal Elements
```javascript
// Step 1.
const container = skyflowClient.container(Skyflow.ContainerType.COMPOSE_REVEAL, containerOptions);
// Step 2.
const cardNumberElement = container.create({
  token: '<TOKEN_4>',
  inputStyles: {
    base: {
      color: '#1d1d1d',
    },
  },
  labelStyles: {
    base: {
      fontSize: '12px',
    },
  },
  errorTextStyles: {
    base: {
      color: '#f44336',
    },
  },
  label: 'card_number',
  altText: 'XXXX XXXX XXXX XXXX',
  redaction: Skyflow.RedactionType.MASKED
});

const cvvElement = container.create({
  token: '<TOKEN_5>',
  inputStyles: {
    base: {
      color: '#1d1d1d',
    },
  },
  label: 'cvv',
  altText: 'XXX',
});

const expiryDate= container.create({
 token: '<TOKEN_6>',
 inputStyles: {
   base: {
     color: '#1d1d1d',
   },
 },
 label: 'expiryDate',
 altText: 'MM/YYYY',
});
// Step 3.
container.mount('#container')
// Step 4.
container
  .reveal()
  .then(data => {
    // Handle success.
  })
  .catch(err => {
    // Handle error.
  });
```
The response below shows that some tokens assigned to the reveal elements get revealed successfully, while others fail and remain unrevealed.

### Sample Response

```
{
  "success": [
     {
     "token": "<TOKEN_4>",
     "value": "xxxxxxxxx4163"
     "valueType": "STRING"
   },
   {
     "token": "<TOKEN_6>",
     "value": "12/2098"
     "valueType": "STRING"
   }
  ],
 "errors": [
    {
       "token": "<TOKEN_5>",
       "error": {
         "code": 404,
         "description": "Tokens not found for <TOKEN_5>"
       } 
   }   
  ]
}
```

## Update Reveal Composable Elements

You can update reveal composable element properties with the `update` interface.

The `update` interface takes the below object:
```javascript
const updateElement = {
  token: 'string',          // Optional, token of the data being revealed.
  inputStyles: {},          // Optional, styles to be applied to the element.
  labelStyles: {},          // Optional, styles to be applied to the label of the reveal element.
  errorTextStyles: {},      // Optional, styles that will be applied to the errorText of the reveal element.
  label: 'string',          // Optional, label for the form element.
  altText: 'string',        // Optional, string that is shown before reveal, will show token if altText is not provided.
  redaction: RedactionType, // Optional, Redaction Type to be applied to data.
  skyflowID: 'string',      // Optional, Skyflow ID of the file to render.
  table: 'string',          // Optional, table name of the file to render.
  column: 'string'          // Optional, column name of the file to render. 
};
```

Only include the properties that you want to update for the specified reveal element. 

Properties your provided when you created the element remain the same until you explicitly update them.


### End to end example
```javascript
// Create a reveal composable container. 
const revealComposableContainer = skyflowClient.container(Skyflow.ContainerType.COMPOSE_REVEAL, containerOptions);

const stylesOptions = {
  inputStyles: {
    base: {
      fontFamily: 'Inter',
      fontStyle: 'normal',
      fontWeight: 400,
      fontSize: '14px',
      lineHeight: '21px',
      width: '294px',
    },
  },
  labelStyles: {},
  errorTextStyles: {
    base: {
      color: '#f44336'
    },
  },
};

// Create reveal elements
const cardHolderNameRevealElement = revealComposableContainer.create({
  token: '<TOKEN_7>',
  altText: 'first name',
  ...stylesOptions,
  label: 'Card Holder Name',
});

const cardNumberRevealElement = revealComposableContainer.create({
  token: '<TOKEN_8>',
  altText: 'xxxx',
  ...stylesOptions,
  label: 'Card Number',
  redaction: 'RedactionType.CARD_NUMBER'
});

// Mount the reveal elements.
revealContainer.mount('#container'); // Assumes there is a div with container
// ...

// Update label, labelStyles properties on cardHolderNameRevealElement.
cardHolderNameRevealElement.update({
  label: 'CARDHOLDER NAME',
  labelStyles: {
    base: {
      color: '#aa11aa'
    }
  }
});

// Update inputStyles, errorTextStyles properties on cardNumberRevealElement.
cardNumberRevealElement.update({
  inputStyles: {
    base: {
      color: '#fff',
      backgroundColor: '#000',
      borderColor: '#f00',
      borderWidth: '5px'
    }
  },
  errorTextStyles: {
    base: {
      backgroundColor: '#000',
    }
  }
});
```

---


## Render a file with a Composable File Element

You can render files using the Skyflow File Element. Use the following steps to securely render a file.

### Step 1: Create a container
Create a container for the form elements using the container(Skyflow.ContainerType) method of the Skyflow client:

```javascript
const container = skyflowClient.container(Skyflow.ContainerType.COMPOSE_REVEAL, containerOptions)
```

### Step 2: Create a File Element
Define a Skyflow Element to render the file as shown below.

```javascript
const fileElement = {  
  inputStyles: {},     // Optional, styles to be applied to the element.
  errorTextStyles: {}, // Optional, styles that will be applied to the errorText of the render element.
  altText: 'string',   // Optional, string that is shown before file render call
  skyflowID: 'string', // Required, skyflow id of the file to render
  column: 'string',    // Required, column name of the file to render
  table: 'string',     // Required, table name of the file to render
};
```
The inputStyles and errorTextStyles parameters accept a styles object as described in the [previous section](https://github.com/skyflowapi/skyflow-js#step-2-create-a-collect-element) for collecting data. But for render file elements, inputStyles accepts only base variant, global style objects.

#### File render options
`create()` accepts an options object as its second argument. For file render elements it supports:

```javascript
const options = {
  returnFileMetadata: true, // Optional. When true, the render response includes fileMetadata (fileName, fileSizeKB, fileType). Default: true.
};

const fileElement = container.create(fileElementInput, options);
```

An example of a inputStyles object:

```javascript
inputStyles: {
  base: {
      height: '400px',
      width: '300px',
  },
  global: {
    '@import' :'url("https://fonts.googleapis.com/css2?family=Roboto&display=swap")',
  }
}
```
An example of a errorTextStyles object:
```javascript
errorTextStyles: {
  base: {
    color: '#f44336',
  },
  global: {
    '@import' :'url("https://fonts.googleapis.com/css2?family=Roboto&display=swap")',
  }
}
```
### Step 3: Mount Container to the DOM
Mount Elements for file rendering to the DOM the same way as Elements used for revealing data. Refer to Step 3 of the [section above](#step-3-mount-container-to-the-dom).

### Step 4: Render File
After you create and mount the element, call the renderFile() method on the element as shown below:
```javascript
fileElement
  .renderFile()
  .then(data => {
    // Handle success.
  })
  .catch(err => {
    // Handle error.
  });
```

### Render a zip file
Zip rendering is opt-in. If the file stored in the vault is a `.zip` archive and you call `renderFile({ zipRender: true })`, the SDK unzips it in the browser and renders a list-detail layout: the extracted files are listed on the left and the selected file is previewed on the right. Without `zipRender: true` the archive is rendered as a single file, exactly as before.

`zipRender: true` only takes effect when the stored file's detected type is `application/zip`, `application/x-zip-compressed` or `application/x-zip`. For any other file type, `renderFile()` falls back to the normal single-file render and `zipRender` is ignored: no error is raised, nothing is logged, and the response has no `unZippedFilesMetadata`.

Only the archive's file list is read up front; each file is extracted the first time it is previewed or downloaded, so large archives stay responsive. Images are previewed in an `<img>` tag, video and audio in their native players, and everything else (such as PDF) through the browser's `<embed>` viewer, so which formats display depends on the browser. 

Files matching a blocked list of extensions and MIME types are listed but neither previewed nor downloadable. The list covers not just scripts, source and SQL files, HTML and executables, but also installer and disk images (`.iso`, `.dmg`, `.vhd`), shortcuts (`.lnk`), packaged apps (`.jar`, `.apk`, `.class`), and nested archives of any common format (`.zip`, `.7z`, `.rar`, `.tar`, `.gz`). The check uses each entry's file extension and the MIME type derived from its name, not the file contents. The message "This file type is not supported for preview." is shown instead, and such files cannot be downloaded through `downloadCurrentFile()`. Only the main zip is extracted. If it contains another zip, that inner zip is listed as one file, for example `reports/archive.zip`, and is not opened: the files inside it do not appear in the list or in `unZippedFilesMetadata`.

`renderFile()` accepts an optional options object. All keys are optional:

```javascript
fileElement.renderFile({
  zipRender: true,                                // Unzip and render the archive contents. Default: false.
  layout: Skyflow.ZipRenderLayout.LIST_DETAIL,    // Zip viewer layout. Skyflow.ZipRenderLayout enum. Only LIST_DETAIL is supported. Default: LIST_DETAIL.
  allowDownload: false,                           // Allow downloadCurrentFile() for the previewed file. Default: false.
  autoSelectFirst: true,                          // Select and preview the first file automatically. Default: true.
  labelMode: Skyflow.ZipLabelMode.BASENAME,       // File list labels. Skyflow.ZipLabelMode enum: BASENAME or PATH. Default: BASENAME.
});
```

Options are validated before rendering the file. A value of the wrong type, or a `layout` or `labelMode` value that is not one of the enum members, makes `renderFile()` reject immediately with a validation error (code 400) whose description names the invalid key, and nothing is rendered.

`Skyflow.ZipRenderLayout` and `Skyflow.ZipLabelMode` are exported as `ZipRenderLayout` and `ZipLabelMode` from the npm package. For example, to show full archive paths in the file list:

```javascript
fileElement.renderFile({
  zipRender: true,
  layout: Skyflow.ZipRenderLayout.LIST_DETAIL,
  labelMode: Skyflow.ZipLabelMode.PATH,
});
```

`Skyflow.ZipLabelMode.PATH` shows the full path of every file, exactly as stored in the zip.

`Skyflow.ZipLabelMode.BASENAME` (the default) shows only the file name, and the full path on hover. When two files have the same name, the SDK adds just enough of the path to tell them apart:

| Files in the zip | Label shown |
| --- | --- |
| `photo.png` | `photo.png` |
| `2024/report.pdf` and `2025/report.pdf` | `2024/report.pdf` and `2025/report.pdf` (parent folder added) |
| `a/x/report.pdf` and `b/x/report.pdf` | `a/x/report.pdf` and `b/x/report.pdf` (the nearest parent folder is `x` for both, so adding it does not help and the full path is used) |

Labels that are too long for the list are cut off with an ellipsis; hovering always shows the full path.

The zip layout accepts three additional, optional style objects on the element. Each accepts only the `base` variant (and `focus` for list items):

```javascript
const fileElement = {
  skyflowID: 'string',
  column: 'string',
  table: 'string',
  inputStyles: { base: { height: '400px' } },  // Optional, applied to the zip layout container.
  zipNavStyles: { base: { width: '30%' } },    // Optional, applied to the file list panel.
  zipNavListItemStyles: {                      // Optional, applied to each file in the list.
    base: { padding: '8px' },
    focus: { border: '2px solid #b0b3b8' },    // Applied to the selected file.
  },
  zipPanelStyles: { base: { width: '70%' } },  // Optional, applied to the preview panel.
};
```

Messages shown inside the preview panel, such as "This file type is not supported for preview.", use the element's `errorTextStyles.base`. An element that already sets `errorTextStyles` therefore gets consistent error styling in the zip viewer with no extra configuration.

For zip files, the `renderFile()` success response also includes `unZippedFilesMetadata`, one entry per extracted file:

```javascript
{
  success: {
    skyflow_id: 'string',
    column: 'string',
    fileMetadata: { ... },
    unZippedFilesMetadata: [
      { name: 'photo.png', size: 20480, type: 'image/png' },
      { name: 'doc.pdf', size: 102400, type: 'application/pdf' },
    ],
  },
}
```

For TypeScript users, the npm package exports `RenderFileResponse` for this response, `UnzippedFileMetadata` for each entry of `unZippedFilesMetadata`, and `RenderOptions` for the `renderFile()` options object.

#### Zip states
- **Loading.** While the archive is being fetched, and again while a selected file's bytes are being extracted for preview, the element shows `...loading`.
- **Empty archive.** If the zip contains no previewable entries , the element shows `No files found in the ZIP archive.` and `renderFile()` resolves with an empty `unZippedFilesMetadata` array.
- **Failed to unzip.** If the archive cannot be fetched or parsed, the element shows `File rendering failed. Please try again later.` and `renderFile()` rejects with an error object whose `errors` carry `code: 400` and the description `Failed to unzip files. Please try again later.`
- **Per-file preview failure.** If one entry cannot be loaded in the preview pane (for example a corrupted file), the panel shows `This file type is not supported for preview.`, the same message used for files blocked by policy. The two cases are distinguished only in the console, where a preview failure is logged with the file name.

These in-pane messages use the element's `errorTextStyles.base`, as described above.

#### Download the currently previewed file
For composable reveal elements rendering a zip file with `allowDownload: true`, call `downloadCurrentFile()` to download the file currently selected in the preview. Download is off by default; without `allowDownload: true` the call is ignored and a warning is logged.

```javascript
fileElement.downloadCurrentFile();
```

### End to end example of file render
```javascript
// Step 1.
const container = skyflowClient.container(Skyflow.ContainerType.COMPOSE_REVEAL, containerOptions);

// REPLACE with your custom implementation to fetch skyflow_id from backend service.
// Sample implementation
fetch("<BACKEND_URL>")
  .then((response) => {

    // on successful fetch skyflow_id
    const skyflowID = response.skyflow_id;

    // Step 2.
    const fileElement = container.create({
      skyflowID: "<TOKEN_4>",
      column: "file",
      table: "table",
      inputStyles: {
        base: {
          height: "400px",
          width: "300px",
        },
      },
      errorTextStyles: {
        base: {
          color: "#f44336",
        },
      },
      altText: "This is an altText",
    });
    // Step 3.
    fileElement.mount("#renderFile"); // Assumes there is a placeholder div with id=renderFile on the page

    const renderButton = document.getElementById("renderFiles"); // button to call render file

    if (renderButton) {
      renderButton.addEventListener("click", () => {
    
    // Step 4.
        fileElement
          .renderFile()
          .then((data) => {
            // Handle success.
          })
          .catch((err) => {
            // Handle error.
          });
      });
    }
  })
  .catch((err) => {
    // failed to fetch skyflow_id
    console.log(err);
  });

```

# Securely deleting data client-side
-  [**Deleting data from the vault**](#deleting-data-from-the-vault)

## Deleting data from the vault

To delete data from the vault, use the `delete(records, options?)` method of the Skyflow client. The `records` parameter takes an array of records to delete in the following format. The `options` parameter is optional and takes an object of deletion parameters. Currently, there are no supported deletion parameters.

```javascript
const records = [
  {
    id: "<SKYFLOW_ID_1>", // skyflow id of the record to delete
    table: "<TABLE_NAME>" // Table from which the record is to be deleted
  },
  {
    // ...additional records here
  },
],

skyflowClient.delete(records);
```

An [example](https://github.com/skyflowapi/skyflow-js/blob/main/packages/skyflow-js/samples/using-script-tag/delete-pure-js.html) of delete call:

```javascript
skyflowClient.delete({
  records: [
    {
      id: "29ebda8d-5272-4063-af58-15cc674e332b",
      table: "cards",
    },
    {
      id: "d5f4b926-7b1a-41df-8fac-7950d2cbd923",
      table: "cards",
    }
  ],
});
```

A sample response:

```json
{
  "records": [
    {
     "skyflow_id": "29ebda8d-5272-4063-af58-15cc674e332b",
     "deleted": true,
    },
    {
     "skyflow_id": "29ebda8d-5272-4063-af58-15cc674e332b",
     "deleted": true,
    }
  ]
}
```

# Set Custom Network messages on container:

Add custom network error messages to a container with the `setError` method.

`setError(ErrorMessages: Record<ErrorType, string>)` sets the error text for the different network errors types. When this method is triggered, all the errors present in the error response are overridden with the specified custom error message. This error is sent on the collect or upload file call on the same container.

### Sample code snippet for setError on collect container
```javascript
const container = skyflowClient.container(Skyflow.ContainerType.COLLECT);

const cardNumber = container.create({
  table: 'pii_fields',
  column: 'primary_card.card_number',
  type: Skyflow.ElementType.CARD_NUMBER,
});

// Set custom error.
container.setError({
  [Skyflow.ErrorType.BAD_REQUEST]: "Bad request. Please check the request payload.",
  [Skyflow.ErrorType.UNAUTHORIZED]: "You are not authorized. Please check your token.",
  [Skyflow.ErrorType.FORBIDDEN]: "Access denied. You do not have permission to perform this action.",
  [Skyflow.ErrorType.TOO_MANY_REQUESTS]: "Too many requests. Please try again later.",
  [Skyflow.ErrorType.INTERNAL_SERVER_ERROR]: "Something went wrong on our end. Please try again later.",
  [Skyflow.ErrorType.BAD_GATEWAY]: "Received an invalid response from the server. Please try again.",
  [Skyflow.ErrorType.SERVICE_UNAVAILABLE]: "Service is temporarily unavailable. Please try again later.",
  [Skyflow.ErrorType.CONNECTION]: "Unable to connect to the server. Please check your network connection.",
  [Skyflow.ErrorType.NOT_FOUND]: "Table not found with custom message",
  [Skyflow.ErrorType.OFFLINE]: "You appear to be offline. Please check your internet connection.",
  [Skyflow.ErrorType.TIMEOUT]: "The request took too long to respond. Please try again.",
  [Skyflow.ErrorType.ABORT]: "The request was aborted.",
  [Skyflow.ErrorType.NETWORK_GENERIC]: "A network error occurred. Please try again.",
});

container
  .collect()
  .then(res => console.log(res))
  .catch(err =>{
    console.log(err);
})
```
#### Sample Error structure:
```json
{ 
  "error":{
        "code":0,
        "description":"You appear to be offline. Please check your internet connection.",
        "type":"OFFLINE"
  },
}
```

`Skyflow.ErrorType` accepts following values:
  - `BAD_REQUEST`
  - `UNAUTHORIZED`
  - `FORBIDDEN`
  - `TOO_MANY_REQUESTS`
  - `INTERNAL_SERVER_ERROR`
  - `BAD_GATEWAY`
  - `SERVICE_UNAVAILABLE`
  - `CONNECTION`
  - `NOT_FOUND`
  - `OFFLINE`
  - `TIMEOUT`
  - `NETWORK_GENERIC`
  - `ABORT`


## Reporting a Vulnerability

If you discover a potential security issue in this project, please reach out to us at security@skyflow.com. Please do not create public GitHub issues or Pull Requests, as malicious actors could potentially view them.


